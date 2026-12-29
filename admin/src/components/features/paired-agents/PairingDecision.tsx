import { userDisplayLabel } from '../../../lib/user-display-label'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentAccessScope, PendingAgentAuthorization } from '../../../facades/agent-access/hooks'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useIsSuperAdmin } from '../../shared/SuperAdminGate'
import { Checkbox } from '../../primitives/Checkbox'
import { MailboxChoices } from './MailboxChoices'
import { APPROVAL_SCOPES, offeredScopes, formatCredentialDate, hasMailScope } from './paired-agent-presentation'

/** The mailboxes ticked for this decision, offered once the mail permission is ticked. */
export type PairingMailSelection = {
  onSelectedChange: (next: string[]) => void
  requestKey: string
  selected: string[]
}

/** An absent custom selection means all permissions in this offer. */
export const useGrantedScopes = (requested: AgentAccessScope[], requestKey: string) => {
  const offered = offeredScopes(requested)
  const eligible = offered.filter(scope => !APPROVAL_SCOPES.includes(scope))
  const approvals = offered.filter(scope => APPROVAL_SCOPES.includes(scope))
  const [custom, setCustom] = useState<{ key: string; scopes: AgentAccessScope[] } | null>(null)
  const [approvalChoices, setApprovalChoices] = useState<{ key: string; scopes: AgentAccessScope[] }>()
  const individual = custom !== null && custom.key === requestKey
  const granted = individual ? eligible.filter(scope => custom.scopes.includes(scope)) : eligible
  const grantedApprovals = approvals.filter(scope =>
    approvalChoices?.key === requestKey && approvalChoices.scopes.includes(scope))
  return {
    individual, eligible, approvals, grantedApprovals, granted: [...granted, ...grantedApprovals],
    onGrantedChange: (scopes: AgentAccessScope[]) => setCustom({ key: requestKey, scopes }),
    onModeChange: (all: boolean) => setCustom(all ? null : { key: requestKey, scopes: [] }),
    onApprovalChange: (scope: AgentAccessScope, checked: boolean) =>
      setApprovalChoices({ key: requestKey, scopes: checked ? [...grantedApprovals, scope]
        : grantedApprovals.filter(held => held !== scope) }),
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
  disabled = false,
  granted,
  lastsWhileUsed,
  mail,
  note,
  onGrantedChange,
  eligible, individual, onModeChange, approvals, grantedApprovals, onApprovalChange,
  teamAvatar,
}: {
  /** What else the decision covers — the OAuth screen's teams. */
  children?: ReactNode
  clientName: string
  credentialExpiresAt: string
  disabled?: boolean
  granted: AgentAccessScope[]
  /** Until revoked or 90 days unused, instead of a date. */
  lastsWhileUsed?: boolean
  /** Which mailboxes the program may read, when it asked to read mail. */
  mail?: PairingMailSelection
  note: ReactNode
  onGrantedChange: (next: AgentAccessScope[]) => void
  approvals: AgentAccessScope[]
  grantedApprovals: AgentAccessScope[]
  onApprovalChange: (scope: AgentAccessScope, checked: boolean) => void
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
  const grantedStandard = granted.filter(scope => !APPROVAL_SCOPES.includes(scope))
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg border border-[var(--bd)] p-3" disabled={disabled}>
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

      {approvals.length === 0 ? <Checkbox checked={!individual} label={t('pairedAgents.allRequested')}
        description={t('pairedAgents.chooseIndividually')} onChange={onModeChange} /> : null}
      {(individual || approvals.length > 0) && eligible.length > 0 ? <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">{t('pairedAgents.ableTo')}</legend>
        <button className="admin-button admin-button-secondary justify-self-start" type="button"
          onClick={() => onGrantedChange(grantedStandard.length === eligible.length ? [] : eligible)}>
          {t(grantedStandard.length === eligible.length ? 'pairedAgents.clearAll' : 'pairedAgents.tickAll')}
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
                ? [...grantedStandard, scope]
                : grantedStandard.filter((held) => held !== scope))}
          />
        ))}
      </fieldset> : eligible.length > 0 ? <p className="text-sm text-[color:var(--tx2)]">
        {eligible.map((scope) => t(`pairedAgents.scopes.${scope}.label`)).join(t('pairedAgents.scopeSummary.separator'))}
      </p> : null}
      {approvals.map(scope => (
        <Checkbox key={scope} checked={grantedApprovals.includes(scope)}
          label={t(`pairedAgents.scopes.${scope}.label`)}
          description={t(`pairedAgents.scopes.${scope}.detail`)}
          onChange={checked => onApprovalChange(scope, checked)} />
      ))}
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
    </fieldset>
  )
}
