import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentStatus } from '../../../facades/agents/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import { agentStatusSentence } from '../../../lib/status-sentences'
import { Pill } from '../../primitives/Pill'
import { AgentAvatarQuickEdit } from './AgentAvatarQuickEdit'
import { AgentStatusDot } from '../../shared/AgentStatusDot'
import { RunStopButton } from '../../shared/RunStopButton'
import { AgentAvailability } from './AgentAvailability'
import { agentDisplayName, agentDisplayRole } from './agent-display-name'

type AgentIdentityBlockProps = {
  agent: AgentRecord
  /**
   * Renders the avatar ahead of the text column. A caller whose own chrome
   * already places the avatar — `ScreenHeader`'s leading lane on the detail
   * page — passes false and keeps only the identity text.
   */
  avatar?: boolean
  avatarSize?: 'lg' | 'xl'
  canEditAvatar: boolean
  /** Extra content under the role line — the agent page's who-manages-it line. */
  children?: ReactNode
  /**
   * The page's own heading vs. a panel's, for correct document structure.
   * `'none'` is for a caller whose screen header already renders the one `h1`
   * (docs/navigation/overview.md §9): a second heading here would be the second `h1`
   * the settle and the live region cannot choose between.
   */
  headingLevel?: 'h1' | 'h2' | 'none'
}

/**
 * Avatar + name + status dot + the status in words (with Stop while a run is live)
 * + role + activity line — the agent's identity, written out once. It was duplicated almost verbatim
 * between `AgentDetailPage`'s header and `AgentDetailDrawer`'s header,
 * including its own copy of the status→tone mapping.
 *
 * Renders only the avatar and the text column, not the surrounding flex row —
 * the page header and the drawer header lay that row out differently (a back
 * button beside it here, close/edit buttons there), and that layout stays
 * with each caller.
 */
export const AgentIdentityBlock = ({
  agent,
  avatar = true,
  avatarSize = 'lg',
  canEditAvatar,
  children,
  headingLevel = 'h2',
}: AgentIdentityBlockProps) => {
  const { t } = useTranslation('agents')
  const displayName = agentDisplayName(agent, t)
  const displayRole = agentDisplayRole(agent, t)
  // A Nessie-managed agent's live status is one of the closed operational
  // reads (`isAgentAccessibleToActor` hard-codes `systemManaged: false`), so
  // asking for it can only 404. Its singleton record carries no operational
  // state either; configuration identity does not stand in for private activity.
  const { data: status } = useAgentStatus(agent.systemManaged === true ? undefined : agent.id)
  const Heading = headingLevel === 'none' ? null : headingLevel

  return (
    <>
      {avatar ? (
        <AgentAvatarQuickEdit agent={agent} canEdit={canEditAvatar} size={avatarSize} />
      ) : null}
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {Heading ? (
            <Heading className="truncate text-2xl font-semibold text-[color:var(--tx)]">
              {displayName}
            </Heading>
          ) : null}
          {!agent.systemManaged ? (
            <>
              <AgentStatusDot status={agent.status} />
              <Pill title={t(`identity.status.${agent.status}`)}
                tone={agentStatusSentence(agent.status).tone} uppercase={false}>
                {t(`identity.status.${agent.status}`)}
              </Pill>
            </>
          ) : null}
          {/* The status read names a current run only while one the viewer
              may read is live — pending, running, or parked on a person's
              approval or answer — and drops it when that run ends, so Stop
              is offered exactly then, and "Stopping…" lasts until the run
              has actually stopped. This is the one Stop a suspended run has:
              a suspension ends the conversation's thinking bubble. */}
          {status?.currentRunId ? (
            <RunStopButton agentName={displayName} runId={status.currentRunId} />
          ) : null}
        </div>
        <div className="truncate text-sm text-[color:var(--tx2)]">{displayRole}</div>
        <div className="mt-1">
          <AgentAvailability
            agentId={agent.id}
            canRepair={canEditAvatar}
            localBindingId={agent.localInferenceBindingId}
            provider={agent.provider}
            systemManaged={agent.systemManaged}
          />
        </div>
        {children}
        {!agent.systemManaged ? (
          <div className="mt-0.5 text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">
            {status?.currentToolName
              ? t('identity.activeTool', { tool: status.currentToolName })
              : t('identity.lastActivity', { date: new Date(agent.lastActivityAt).toLocaleString() })}
          </div>
        ) : null}
      </div>
    </>
  )
}
