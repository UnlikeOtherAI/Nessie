import { Fragment, lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  chartIntervalLabel, readInvestigation, readReferenceList, type ChatComponentName, type readVoiceCallRecord,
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
import { MailSurfaceDoorwayChip, readMailSurfaceDoorway } from './MailSurfaceDoorway'
import { MessageRefChip } from './MessageRefChip'
import { MessageUiCards } from './MessageUiCards'
import { ApprovalGate } from './ApprovalGate'
import { RunStopContinue } from './RunStopContinue'
import { RunRestart } from './RunRestart'
import { TodoProgressCard } from './TodoProgressCard'
import { VoiceCallMessage } from './VoiceCallMessage'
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
// Nor the email account card, with the whole mailbox connection form it opens.
const EmailAccountConnectCard = lazy(() => import('./EmailAccountConnectCard')
  .then(module => ({ default: module.EmailAccountConnectCard })))


interface ChatSurfaceProps {
  message: ThreadMessageRecord
  components: ChatComponentName[] | undefined
  voiceCall: ReturnType<typeof readVoiceCallRecord>
  projectedReceipt: boolean
  content: ReactNode
  readOnly: boolean
  displayText: string
  isExternalAgent: boolean
  transcriptAttachment?: AttachmentRecord
  onOpenThread?: (rootMessageId: string) => void
}

const replacesText = new Set<ChatComponentName>([
  'AgentCard', 'SearchResults', 'Research', 'Outbox', 'Tickets', 'Specialists', 'Outcome',
])

/** A catalog node can read only the contribution of its enclosing message.
 * Presenters retain their authenticated queries, field state and action handlers. */
export function ChatMessageSurface({
  message, components, voiceCall, projectedReceipt, readOnly, content, displayText,
  isExternalAgent, transcriptAttachment, onOpenThread,
}: ChatSurfaceProps) {
  const { metadata, id } = message
  const { t } = useTranslation('channels')
  const tableEnabled = useCarriesTableCard(metadata)
  if (message.deletedAt || message.restricted) return null
  if (!components?.length) return <>{content}</>
  const investigationPlace = !projectedReceipt && !readOnly && !message.requiresConfirmation ? {
    messageId: id, threadId: message.threadId, rootMessageId: message.rootMessageId ?? id,
    agentId: message.agentId ?? undefined, principalUserId: message.onBehalfOfUserId ?? undefined,
    openReplies: onOpenThread,
  } : undefined
  const hasRecords = message.role === 'assistant' && !!metadata?.referenceList && !!readReferenceList(metadata)
  const doorway = components.includes('Mail') ? readMailSurfaceDoorway(metadata) : null
  const mailPreview = doorway && (!projectedReceipt || doorway.mode === 'thread' || Boolean(doorway.threadIds?.length))
  const replace = components.some(name => replacesText.has(name)
    || (name === 'RecordList' && hasRecords)
    || (name === 'Table' && tableEnabled) || (name === 'VoiceCall' && !!voiceCall) || (name === 'Mail' && mailPreview))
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
      case 'Approval': return <ApprovalGate projectedReceipt={projectedReceipt} metadata={metadata} messageContent={prose} />
      case 'VoiceCall': {
        return voiceCall && <VoiceCallMessage compacted={voiceCall.compacted} content={displayText}
          transcriptAttachmentId={voiceCall.transcriptAttachmentId} transcriptAttachment={transcriptAttachment} />
      }
      case 'IntegrationResults': return <MessageUiCards metadata={metadata} isExternalAgent={isExternalAgent} />
      case 'DashboardWidgets': return readMessageEmbedIds(metadata).map(embedId => (
        <div className="mt-2" key={embedId}><EmbeddedWidget embedId={embedId} surface="message" place={investigationPlace} /></div>
      ))
      case 'Dashboard': return <DashboardPresentation threadId={message.threadId}
        metadata={{ dashboardPresentation: metadata?.dashboardPresentation }} />
      case 'Tickets': return <TaskListPresentation metadata={metadata} messageId={id} threadId={message.threadId}
        rootMessageId={message.rootMessageId ?? undefined} projectedReceipt={projectedReceipt} readOnly={readOnly} />
      case 'RecordList': return hasRecords && <ReferenceListPresentation messageId={id} metadata={metadata} />
      case 'ConnectComms': return !projectedReceipt && <CommsConnectCard metadata={metadata} />
      case 'ConnectEmail': return !projectedReceipt
        && <Suspense fallback={null}><EmailAccountConnectCard metadata={metadata} /></Suspense>
      case 'Mail': return mailPreview && <MailSurfaceDoorwayChip projectedReceipt={projectedReceipt} messageId={id} metadata={metadata} />
      case 'Permissions': return !projectedReceipt && <Suspense fallback={null}><ScopeRequestCard metadata={metadata} /></Suspense>
      case 'RuleReceipt': return <AllowedByRuleCard metadata={metadata} />
      case 'AppSetup': return !projectedReceipt && <Suspense fallback={null}><AppSetupCard metadata={metadata} /></Suspense>
      case 'ContinueRun': return !projectedReceipt && <RunStopContinue metadata={metadata} />
      case 'RestartRun': return !projectedReceipt && <RunRestart metadata={metadata} />
      case 'AgentCard': return <AgentCardMessage projectedReceipt={projectedReceipt} metadata={{ agentCard: metadata?.agentCard }} />
      case 'Outcome': return <OutcomeJobMessage projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'Specialists': return <SpecialistTeamMessage metadata={metadata} />
      case 'SearchResults': return <WebSearchResultsCard place={investigationPlace} projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'Progress': return <TodoProgressCard metadata={metadata} />
      case 'Handoff': return <AgentHandoffDoorway metadata={metadata} />
      case 'Conversation': return <ConversationCard metadata={metadata} />
      case 'Research': return <ResearchRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'ResearchNotice': return <ResearchNoticeActions projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'Outbox': return <OutboxRequestCard metadata={metadata} />
      case 'Table': return tableEnabled && <Suspense fallback={null}><TableCard metadata={metadata} /></Suspense>
      case 'WorkflowRun': return <WorkflowRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'WorkflowPreview': return <WorkflowPreviewCard metadata={{ workflowPreview: metadata?.workflowPreview }} />
      case 'TicketWorkEvent': return null // This event owns the system row in ChannelMessageFeed.
    }
  }
  return (
    <>
      {!components.includes('MessageReference') && !components.includes('Approval') ? prose : null}
      {components.map(name => name === 'MessageReference' ? (
        <Fragment key={name}>{draw(name)}{components.includes('Approval') ? null : prose}</Fragment>
      ) : (
        <div className="chat-surface-part" data-theme="daylight" key={name}>{draw(name)}</div>
      ))}
    </>
  )
}
