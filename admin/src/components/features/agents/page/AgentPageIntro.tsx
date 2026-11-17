import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useAgentStatus } from '../../../../facades/agents/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { agentStatusSentence } from '../../../../lib/status-sentences'
import { Pill } from '../../../primitives/Pill'
import { useAdminContentFrame } from '../../../shared/AdminContentFrame'
import { RunStopButton } from '../../../shared/RunStopButton'
import { AgentAvailability } from '../AgentAvailability'
import { agentOwnershipLabel } from '../AgentOwnershipState'
import { agentDisplayName, agentDisplayRole } from '../../../shared/agent-display-name'
import { useAgentEditViewer } from '../agent-edit-authority'

type AgentPageIntroProps = {
  agent: AgentRecord
  builtIn: boolean
  canEdit: boolean
  /** The tab strip; absent while the page is still loading what decides it. */
  tabs?: ReactNode
}

/**
 * A fixed band between the header and a tab's own scrolling body, on the same
 * gutter as `PageBody` and `PageFooter` so its content lines up with theirs.
 */
export const AgentPageBand = ({ children, className = '', fill = false, testId }: {
  children: ReactNode
  className?: string
  /** Takes the height that is left, for a surface that scrolls inside itself. */
  fill?: boolean
  testId?: string
}) => {
  const { pathname } = useLocation()
  const framed = useAdminContentFrame().owns(pathname)
  return (
    <div className={`${fill ? 'flex min-h-0 flex-1 flex-col' : 'shrink-0'} ${framed ? 'px-0' : 'px-[var(--page-gutter)]'} ${className}`} data-testid={testId}>
      <div className={[fill ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'grid min-w-0 gap-3', framed ? 'admin-content-page-stack' : ''].filter(Boolean).join(' ')}>
        {children}
      </div>
    </div>
  )
}

/**
 * Below the header's rule, above every tab's body and never scrolled away:
 * what the agent is doing in words, with Stop while a run is live; what it is
 * for and who manages it; then the tab strip. Somebody who does not manage the
 * agent is told whom to ask here, on every tab.
 */
export const AgentPageIntro = ({ agent, builtIn, canEdit, tabs }: AgentPageIntroProps) => {
  const { t } = useTranslation('agentPage')
  const { t: agentsT } = useTranslation('agents')
  const viewer = useAgentEditViewer()
  // A built-in agent's live status read is closed (it 404s); the record alone
  // says what state it was last in.
  const { data: status } = useAgentStatus(builtIn ? undefined : agent.id, false)
  const role = agentDisplayRole(agent, agentsT)
  const manager = builtIn ? t('builtIn.provided') : agentOwnershipLabel(agent, viewer)

  return (
    <AgentPageBand className="pt-4" testId="agent-page-intro">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[color:var(--tx3)]">
          <Pill height="control" tone={agentStatusSentence(agent.status).tone} uppercase={false}>
            {agentsT(`identity.status.${agent.status}`)}
          </Pill>
          {/* The status read names a run only while one the viewer may read is
              live, so Stop is offered exactly then. */}
          {status?.currentRunId ? (
            <RunStopButton agentName={agentDisplayName(agent, agentsT)} runId={status.currentRunId} />
          ) : null}
          {status?.currentToolName ? <span>{t('status.using', { tool: status.currentToolName })}</span> : null}
          <AgentAvailability
            agentId={agent.id}
            canRepair={canEdit}
            localBindingId={agent.localInferenceBindingId}
            provider={agent.provider}
            poll={false}
            systemManaged={agent.systemManaged}
          />
          <p className="min-w-0 text-sm text-[color:var(--tx2)]">
            {role ? <span className="text-[color:var(--tx)]">{role}</span> : null}
            {role ? ' · ' : ''}
            <span data-testid="agent-manager">
              {manager}
              {!canEdit && !builtIn ? ` · ${t('about.askManager')}` : ''}
            </span>
          </p>
        </div>
        {tabs}
    </AgentPageBand>
  )
}
