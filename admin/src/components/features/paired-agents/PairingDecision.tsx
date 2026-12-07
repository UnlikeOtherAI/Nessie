import { userDisplayLabel } from '../../../lib/user-display-label'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentAccessScope, PendingAgentAuthorization } from '../../../facades/agent-access/hooks'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { Checkbox } from '../../primitives/Checkbox'
import { MailboxChoices } from './MailboxChoices'
import { offeredScopes, formatCredentialDate, hasMailScope } from './paired-agent-presentation'

/** The mailboxes ticked for this decision, offered once the mail permission is ticked. */
export type PairingMailSelection = {
  onSelectedChange: (next: string[]) => void
  requestKey: string
  selected: string[]
}

/** An absent custom selection means all permissions in this offer. */
export const useGrantedScopes = (requested: AgentAccessScope[], requestKey: string) => {
  const eligible = offeredScopes(requested, useIsSuperAdmin())
  const [custom, setCustom] = useState<{ key: string; scopes: AgentAccessScope[] } | null>(null)
  const individual = custom !== null && custom.key === requestKey
  const granted = individual ? eligible.filter((scope) => custom.scopes.includes(scope)) : eligible
  return {
    individual, granted, eligible,
    onGrantedChange: (scopes: AgentAccessScope[]) => setCustom({ key: requestKey, scopes }),
    onModeChange: (all: boolean) => setCustom(all ? null : { key: requestKey, scopes: [] }),
  }
}

/**
 * The server refuses a pairing with no active project and team, and it used to
 * do so only after the click. Saying it up front costs a person nothing;
 * finding out by pressing Allow costs them the guess about what went wrong.
 */
export const usePairingTenantReady = (): boolean => {
  const { me } = useAuthSession()
  return Boolean(me?.context.projectId && me?.context.teamId)
}

/** Keep a checked choice bound to the offer actually shown to the person. */
export const useTeamAvatarConsent = (offer: PendingAgentAuthorization['teamAvatarConsent'], enabled: boolean) => {
  const { me } = useAuthSession()
  const [selection, setSelection] = useState<string>()
  const team = activeTeam(me)
  const displayedTeamMatches = team && offer && (team.uoaTeam
    ? team.teamId === offer.uoaTeamId && (!team.avatarTeamId || team.avatarTeamId === offer.teamId)
    : team.teamId === offer.teamId)
  const validOffer = enabled && me && offer?.teamId === me.context.teamId
    && offer?.organizationId === me.context.organizationId && displayedTeamMatches ? offer : undefined
  const proof = validOffer?.proof === selection && team?.label && team.orgName ? selection : undefined
  return {
    proof,
    clear: () => setSelection(undefined),
    choice: validOffer && team?.label && team.orgName ? {
      checked: Boolean(proof), onChange: (checked: boolean) => setSelection(checked ? validOffer.proof : undefined),
      organization: team.orgName, team: team.label,
    } : undefined,
  }
}

/**
 * What a person decides when a program asks to work as them: who is asking,
 * until when, and which of the asked-for permissions to grant.
 *
 * One panel for both ways a program asks — a device code typed on the Programs
 * page, or ChatGPT or Claude sending the browser here to sign in — because it
 * is one decision. `note` is the one line that differs: what the person can
 * check that the program's own name cannot tell them, so it comes first.
 */
export const PairingDecision = ({
  children,
  clientName,
  credentialExpiresAt,
  granted,
  lastsWhileUsed,
  mail,
  note,
  onGrantedChange,
  eligible, individual, onModeChange,
  teamAvatar,
}: {
  /** What else the decision covers — the OAuth screen's teams. */
  children?: ReactNode
  clientName: string
  credentialExpiresAt: string
  granted: AgentAccessScope[]
  /** Until revoked or 90 days unused, instead of a date. */
  lastsWhileUsed?: boolean
  /** Which mailboxes the program may read, when it asked to read mail. */
  mail?: PairingMailSelection
  note: ReactNode
  onGrantedChange: (next: AgentAccessScope[]) => void
  eligible: AgentAccessScope[]
  individual: boolean
  onModeChange: (all: boolean) => void
  teamAvatar?: { checked: boolean; onChange: (checked: boolean) => void; organization: string; team: string }
}) => {
  const { i18n, t } = useTranslation('settings')
  const { me } = useAuthSession()
  // Whose data the program gets: the person, in the team selected now. A
  // person with several teams cannot otherwise tell which one they are lending.
  const team = activeTeam(me)?.label
  // For a platform superuser the agents permission reaches one thing more, so the screen says so.
  const superUser = useIsSuperAdmin()
  return (
    <div className="grid gap-3 rounded-lg border border-[var(--bd)] p-3">
      <div className="grid gap-1">
        <div className="text-sm font-medium text-[var(--tx)]">
          <span className="font-semibold">{clientName}</span>
          {lastsWhileUsed
            ? t('pairedAgents.wantsToWorkWhileUsed')
            : t('pairedAgents.wantsToWorkUntil', { date: formatCredentialDate(credentialExpiresAt, i18n.language) })}
        </div>
        {me && team ? (
          <p className="text-xs text-[color:var(--tx3)]">
            {t('pairedAgents.worksInTeam', { name: userDisplayLabel(me.user.displayName), team })}
          </p>
        ) : null}
      </div>

      {/* First, before the permissions: what to check before allowing. */}
      <p className="text-sm text-[color:var(--tx2)]">{note}</p>

      <Checkbox checked={!individual} label={t('pairedAgents.allRequested')}
        description={t('pairedAgents.chooseIndividually')} onChange={onModeChange} />
      {individual ? <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">{t('pairedAgents.ableTo')}</legend>
        <button className="admin-button admin-button-secondary justify-self-start" type="button"
          onClick={() => onGrantedChange(granted.length === eligible.length ? [] : eligible)}>
          {t(granted.length === eligible.length ? 'pairedAgents.clearAll' : 'pairedAgents.tickAll')}
        </button>
        {eligible.map((scope) => (
          <Checkbox
            checked={granted.includes(scope)}
            description={scope === 'agents_write' && superUser
              ? `${t('pairedAgents.scopes.agents_write.detail')} ${t('pairedAgents.superUserTemplates')}`
              : t(`pairedAgents.scopes.${scope}.detail`)}
            key={scope}
            label={t(`pairedAgents.scopes.${scope}.label`)}
            onChange={(checked) =>
              onGrantedChange(checked
                ? [...granted, scope]
                : granted.filter((held) => held !== scope))}
          />
        ))}
      </fieldset> : <p className="text-sm text-[color:var(--tx2)]">
        {eligible.map((scope) => t(`pairedAgents.scopes.${scope}.label`)).join(t('pairedAgents.scopeSummary.separator'))}
      </p>}
      {mail && hasMailScope(granted) ? (
        <MailboxChoices
          onSelectedChange={mail.onSelectedChange}
          requestKey={mail.requestKey}
          selected={mail.selected}
        />
      ) : null}
      {children}
      {teamAvatar ? (
        <Checkbox
          checked={teamAvatar.checked}
          description={t('pairedAgents.teamAvatar.detail', {
            program: clientName, organization: teamAvatar.organization, team: teamAvatar.team,
          })}
          label={t('pairedAgents.teamAvatar.label')}
          onChange={teamAvatar.onChange}
        />
      ) : null}
    </div>
  )
}
