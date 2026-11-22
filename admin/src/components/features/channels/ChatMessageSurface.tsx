import { lazy, Suspense, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  chartIntervalLabel, createChatSurface, readChatComponents, readInvestigation, readReferenceList, type ChatComponentName,
} from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { AttachmentRecord } from '../../../lib/uploads'
import { useCarriesTableCard } from '../tables/card/carries-table-card'
import { SpecialistTeamMessage } from './SpecialistTeamMessage'
import { AgentCardMessage } from './AgentCardMessage'
import { OutcomeJobMessage } from './OutcomeJobMessage'
import { AgentHandoffDoorway } from './AgentHandoffDoorway'
import { AllowedByRuleCard } from './AllowedByRuleCard'
import { CommsConnectCard } from './CommsConnectCard'
import { ConversationCard } from './ConversationCard'
import { EmailAccountConnectCard } from './EmailAccountConnectCard'
import { MailSurfaceDoorwayChip, readMailSurfaceDoorway } from './MailSurfaceDoorway'
import { MessageRefChip } from './MessageRefChip'
import { MessageUiCards } from './MessageUiCards'
import { ApprovalGate } from './ApprovalGate'
import { RunStopContinue } from './RunStopContinue'
import { RunRestart } from './RunRestart'
import { TodoProgressCard } from './TodoProgressCard'
import { VoiceCallMessage, readVoiceCallRecord } from './VoiceCallMessage'
import { WebSearchResultsCard } from './WebSearchResultsCard'
import { WorkflowPreviewCard } from './WorkflowPreviewCard'
import { WorkflowRunCard } from './WorkflowRunCard'
import { ResearchNoticeActions, ResearchRunCard } from '../deep-water/ResearchRunCard'
import { OutboxRequestCard } from '../comms/outbox/OutboxRequestCard'
import { DashboardPresentation } from '../dashboards/DashboardPresentation'
import { TaskListPresentation } from './TaskListPresentation'
import { ReferenceListPresentation } from './ReferenceListPresentation'
import { EmbeddedWidget, readMessageEmbedIds } from '../dashboards/EmbeddedWidget'
// Ordinary messages do not load app connection UI or start its setup hooks.
const AppSetupCard = lazy(() => import('./AppSetupCard')
  .then(module => ({ default: module.AppSetupCard })))
// Nor do they load the table card and the Tables hooks behind it.
const TableCard = lazy(() => import('../tables/card/TableCard')
  .then(module => ({ default: module.TableCard })))
// Nor the provider permission card, with its product marks and both permission catalogs.
const ScopeRequestCard = lazy(() => import('./ScopeRequestCard')
  .then(module => ({ default: module.ScopeRequestCard })))


interface ChatSurfaceProps {
  message: ThreadMessageRecord
  content: ReactNode
  readOnly: boolean
  displayText: string
  isExternalAgent: boolean
  transcriptAttachment?: AttachmentRecord
  onOpenThread?: (rootMessageId: string) => void
}

const replacesText = new Set<ChatComponentName>([
  'AgentCard', 'SearchResults', 'Research', 'Outbox', 'Tickets', 'Specialists', 'Outcome', 'VoiceCall',
])

/** A catalog node can read only the contribution of its enclosing message.
 * Presenters retain their authenticated queries, field state and action handlers. */
export function ChatMessageSurface({
  message, readOnly, content, displayText, isExternalAgent, transcriptAttachment, onOpenThread,
}: ChatSurfaceProps) {
  const { metadata, id } = message
  const { t } = useTranslation('channels')
  const tableEnabled = useCarriesTableCard(metadata)
  const components = useMemo(() => {
    const wire: unknown = message.chatSurface === undefined
      ? createChatSurface(id, metadata, message.threadId, message.role) : message.chatSurface
    return wire ? readChatComponents(wire, id, message.threadId) : undefined
  }, [id, metadata, message.chatSurface, message.threadId, message.role])
  if (message.deletedAt || message.restricted) return null
  if (!components) return <>{content}</>
  const investigationPlace = !readOnly && !message.requiresConfirmation ? {
    messageId: id, threadId: message.threadId, rootMessageId: message.rootMessageId ?? id,
    agentId: message.agentId ?? undefined, principalUserId: message.onBehalfOfUserId ?? undefined,
    openReplies: onOpenThread,
  } : undefined
  const hasRecords = message.role === 'assistant' && !!metadata?.referenceList && !!readReferenceList(metadata)
  const replace = components.some(name => replacesText.has(name)
    || (name === 'RecordList' && hasRecords)
    || (name === 'Table' && tableEnabled) || (name === 'Mail' && !!readMailSurfaceDoorway(metadata)))
  const prose = replace ? null : content

  function draw(name: ChatComponentName): ReactNode {
    switch (name) {
      case 'SelectedEvidence': {
        const selection = message.role === 'user' ? readInvestigation(metadata)?.selection : undefined
        if (!selection) return null
        return selection.kind === 'search' ? (
          <a href={selection.url} target="_blank" rel="noreferrer noopener"
            className="block truncate text-xs underline">{selection.url}</a>
        ) : <p className="text-xs">{t('child.investigate.selectedPeriod', { period: chartIntervalLabel(selection) })}</p>
      }
      case 'MessageReference': return <MessageRefChip metadata={metadata} onOpenThread={onOpenThread} />
      case 'Approval': return <ApprovalGate metadata={metadata} messageContent={prose} />
      case 'VoiceCall': {
        const call = readVoiceCallRecord(metadata)
        return call && <VoiceCallMessage compacted={call.compacted} content={displayText}
          transcriptAttachmentId={call.transcriptAttachmentId} transcriptAttachment={transcriptAttachment} />
      }
      case 'IntegrationResults': return <MessageUiCards metadata={metadata} isExternalAgent={isExternalAgent} />
      case 'DashboardWidgets': return readMessageEmbedIds(metadata).map(embedId => (
        <div className="mt-2" key={embedId}><EmbeddedWidget embedId={embedId} surface="message" place={investigationPlace} /></div>
      ))
      case 'Dashboard': return <DashboardPresentation threadId={message.threadId}
        metadata={{ dashboardPresentation: metadata?.dashboardPresentation }} />
      case 'Tickets': return <TaskListPresentation metadata={metadata} messageId={id} threadId={message.threadId}
        rootMessageId={message.rootMessageId ?? undefined} readOnly={readOnly} />
      case 'RecordList': return hasRecords && <ReferenceListPresentation messageId={id} metadata={metadata} />
      case 'ConnectComms': return <CommsConnectCard metadata={metadata} />
      case 'ConnectEmail': return <EmailAccountConnectCard metadata={metadata} />
      case 'Mail': return <MailSurfaceDoorwayChip messageId={id} metadata={metadata} />
      case 'Permissions': return <Suspense fallback={null}><ScopeRequestCard metadata={metadata} /></Suspense>
      case 'RuleReceipt': return <AllowedByRuleCard metadata={metadata} />
      case 'AppSetup': return <Suspense fallback={null}><AppSetupCard metadata={metadata} /></Suspense>
      case 'ContinueRun': return <RunStopContinue metadata={metadata} />
      case 'RestartRun': return <RunRestart metadata={metadata} />
      case 'AgentCard': return <AgentCardMessage metadata={{ agentCard: metadata?.agentCard }} />
      case 'Outcome': return <OutcomeJobMessage metadata={metadata} />
      case 'Specialists': return <SpecialistTeamMessage metadata={metadata} />
      case 'SearchResults': return <WebSearchResultsCard metadata={metadata} place={investigationPlace} />
      case 'Progress': return <TodoProgressCard metadata={metadata} />
      case 'Handoff': return <AgentHandoffDoorway metadata={metadata} />
      case 'Conversation': return <ConversationCard metadata={metadata} />
      case 'Research': return <ResearchRunCard metadata={metadata} />
      case 'ResearchNotice': return <ResearchNoticeActions metadata={metadata} />
      case 'Outbox': return <OutboxRequestCard metadata={metadata} />
      case 'Table': return tableEnabled && <Suspense fallback={null}><TableCard metadata={metadata} /></Suspense>
      case 'WorkflowRun': return <WorkflowRunCard metadata={metadata} />
      case 'WorkflowPreview': return <WorkflowPreviewCard metadata={{ workflowPreview: metadata?.workflowPreview }} />
      case 'TicketWorkEvent': return null // This event owns the system row in ChannelMessageFeed.
    }
  }
  return (
    <>
      {components.includes('MessageReference') ? draw('MessageReference') : null}
      {components.includes('Approval') ? null : prose}
      {components.map(name => name === 'MessageReference' ? null : (
        <div className="chat-surface-part" data-theme="daylight" key={name}>{draw(name)}</div>
      ))}
    </>
  )
}
