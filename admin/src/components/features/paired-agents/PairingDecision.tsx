import { userDisplayLabel } from '../../../lib/user-display-label'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentAccessScope } from '../../../facades/agent-access/hooks'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { StepHeading } from '../../shared/StepHeading'
import { SCOPE_ORDER, UNTICKED_SCOPES, formatCredentialDate } from './paired-agent-presentation'

/**
 * The scopes a person grants, starting from the ordinary workspace scopes asked for.
 *
 * Messaging a customer and operating a website can act outside Nessie, so
 * those permissions start unticked
 * (`UNTICKED_SCOPES`). Publishing left this screen entirely and became an
 * approval per document.
 */
export const useGrantedScopes = (requested: AgentAccessScope[]) => {
  const [granted, setGranted] = useState<AgentAccessScope[]>([])
  useEffect(() => {
    setGranted(requested.filter((scope) => !UNTICKED_SCOPES.includes(scope)))
  }, [requested])
  return [granted, setGranted] as const
}

/**
 * The server refuses to connect a program with no active project and team, and
 * it used to do so only after the click. Saying it up front costs a person
 * nothing; finding out by pressing Allow costs them the guess about what went
 * wrong.
 */
export const usePairingTenantReady = (): boolean => {
  const { me } = useAuthSession()
  return Boolean(me?.context.projectId && me?.context.teamId)
}

/**
 * What the decision asks, above its panel. Both ways a program arrives read
 * it, so the code dialog's second step and the screen ChatGPT or Claude opens
 * are the same question in the same words.
 */
export const DecisionHeading = () => {
  const { t } = useTranslation('settings')
  return <StepHeading text={t('pairedAgents.decide.text')} title={t('pairedAgents.decide.title')} />
}

/**
 * What a person decides when a program asks to work as them: who is asking,
 * until when, and which of the asked-for permissions to grant.
 *
 * One panel for both ways a program asks — a code typed on the Programs page,
 * or ChatGPT or Claude sending the browser here to sign in — because it is one
 * decision. `note` is the one line that differs: what the person can
 * check that the program's own name cannot tell them, so it comes first.
 */
export const PairingDecision = ({
  children,
  clientName,
  credentialExpiresAt,
  granted,
  note,
  onGrantedChange,
  requested,
}: {
  /** What else the decision covers — the OAuth screen's teams. */
  children?: ReactNode
  clientName: string
  credentialExpiresAt: string
  granted: AgentAccessScope[]
  note: ReactNode
  onGrantedChange: (next: AgentAccessScope[]) => void
  requested: AgentAccessScope[]
}) => {
  const { i18n, t } = useTranslation('settings')
  const { me } = useAuthSession()
  // Whose data the program gets: the person, in the team selected now. A
  // person with several teams cannot otherwise tell which one they are lending.
  const team = activeTeam(me)?.label
  return (
    <div className="grid gap-3 rounded-lg border border-[var(--bd)] p-3">
      <div className="grid gap-1">
        <div className="text-sm font-medium text-[var(--tx)]">
          <span className="font-semibold">{clientName}</span>
          {t('pairedAgents.wantsToWorkUntil', { date: formatCredentialDate(credentialExpiresAt, i18n.language) })}
        </div>
        {me && team ? (
          <p className="text-xs text-[color:var(--tx3)]">
            {t('pairedAgents.worksInTeam', { name: userDisplayLabel(me.user.displayName), team })}
          </p>
        ) : null}
      </div>

      {/* First, before the permissions: what to check before allowing. */}
      <p className="text-sm text-[color:var(--tx2)]">{note}</p>

      <p className="text-xs uppercase tracking-wide text-[color:var(--tx3)]">
        {t('pairedAgents.ableTo')}
      </p>
      <div className="grid gap-2">
        {SCOPE_ORDER.filter((scope) => requested.includes(scope)).map((scope) => (
          <Checkbox
            checked={granted.includes(scope)}
            description={t(`pairedAgents.scopes.${scope}.detail`)}
            key={scope}
            label={t(`pairedAgents.scopes.${scope}.label`)}
            onChange={(checked) =>
              onGrantedChange(checked
                ? [...granted, scope]
                : granted.filter((held) => held !== scope))}
          />
        ))}
      </div>
      {children}
    </div>
  )
}
