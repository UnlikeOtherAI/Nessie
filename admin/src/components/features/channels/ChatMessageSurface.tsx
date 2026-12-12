import { Fragment, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  chartIntervalLabel, readInvestigation, readMessageEmbedIds, readReferenceList, readTaskListPresentation,
  type ChatComponentName, type readVoiceCallRecord,
} from '@nessie/schemas'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import type { ThreadMessageRecord } from '../../../lib/api-client'
import type { AttachmentRecord } from '../../../lib/uploads'
import { useCarriesTableCard } from '../tables/card/carries-table-card'
import { mailDoorwayShowsEmails, readMailSurfaceDoorway } from './mail-surface-doorway'
import {
  CompactCardFallback, DashboardFallback, EmailCardFallback, EmailConnectFallback, EmbeddedWidgetFallback,
  MailLauncherFallback, ResearchCardFallback, TicketListFallback,
} from './message-card-fallbacks'
import { MessageRefChip } from './MessageRefChip'

// Every message card loads only when a conversation actually renders that card
// (docs/standards/admin/first-load.md). Each uses a height-preserving fallback
// so the feed keeps its scroll position while the chunk arrives.
const TaskListPresentation = lazyDoorway(() => import('./TaskListPresentation')
  .then(module => module.TaskListPresentation))
const TicketWorkStartedCard = lazyDoorway(() => import('./TicketWorkStartedCard')
  .then(module => module.TicketWorkStartedCard))
const MailSurfaceDoorwayChip = lazyDoorway(() => import('./MailSurfaceDoorway')
  .then(module => module.MailSurfaceDoorwayChip))
const EmailAccountConnectCard = lazyDoorway(() => import('./EmailAccountConnectCard')
  .then(module => module.EmailAccountConnectCard))
const ResearchRunCard = lazyDoorway(() => import('../deep-water/ResearchRunCard')
  .then(module => module.ResearchRunCard))
const ResearchNoticeActions = lazyDoorway(() => import('../deep-water/ResearchRunCard')
  .then(module => module.ResearchNoticeActions))
const DashboardPresentation = lazyDoorway(() => import('../dashboards/DashboardPresentation')
  .then(module => module.DashboardPresentation))
const EmbeddedWidget = lazyDoorway(() => import('../dashboards/EmbeddedWidget')
  .then(module => module.EmbeddedWidget))
const AppSetupCard = lazyDoorway(() => import('./AppSetupCard').then(module => module.AppSetupCard))
const TableCard = lazyDoorway(() => import('../tables/card/TableCard').then(module => module.TableCard))
const ScopeRequestCard = lazyDoorway(() => import('./ScopeRequestCard').then(module => module.ScopeRequestCard))
const AgentCardMessage = lazyDoorway(() => import('./AgentCardMessage').then(module => module.AgentCardMessage))
const ApprovalGate = lazyDoorway(() => import('./ApprovalGate').then(module => module.ApprovalGate))
const OutboxRequestCard = lazyDoorway(() =>
  import('../comms/outbox/OutboxRequestCard').then(module => module.OutboxRequestCard))
const MessageUiCards = lazyDoorway(() => import('./MessageUiCards').then(module => module.MessageUiCards))
const SpecialistTeamMessage = lazyDoorway(() =>
  import('./SpecialistTeamMessage').then(module => module.SpecialistTeamMessage))
const OutcomeJobMessage = lazyDoorway(() => import('./OutcomeJobMessage').then(module => module.OutcomeJobMessage))
const AgentHandoffDoorway = lazyDoorway(() =>
  import('./AgentHandoffDoorway').then(module => module.AgentHandoffDoorway))
const AllowedByRuleCard = lazyDoorway(() => import('./AllowedByRuleCard').then(module => module.AllowedByRuleCard))
const CommsConnectCard = lazyDoorway(() => import('./CommsConnectCard').then(module => module.CommsConnectCard))
const ConversationCard = lazyDoorway(() => import('./ConversationCard').then(module => module.ConversationCard))
const RunStopContinue = lazyDoorway(() => import('./RunStopContinue').then(module => module.RunStopContinue))
const RunRestart = lazyDoorway(() => import('./RunRestart').then(module => module.RunRestart))
const TodoProgressCard = lazyDoorway(() => import('./TodoProgressCard').then(module => module.TodoProgressCard))
const VoiceCallMessage = lazyDoorway(() => import('./VoiceCallMessage').then(module => module.VoiceCallMessage))
const WebSearchResultsCard = lazyDoorway(() =>
  import('./WebSearchResultsCard').then(module => module.WebSearchResultsCard))
const WorkflowPreviewCard = lazyDoorway(() =>
  import('./WorkflowPreviewCard').then(module => module.WorkflowPreviewCard))
const WorkflowRunCard = lazyDoorway(() => import('./WorkflowRunCard').then(module => module.WorkflowRunCard))
const ReferenceListPresentation = lazyDoorway(() =>
  import('./ReferenceListPresentation').then(module => module.ReferenceListPresentation))
const CardTextFallback = lazyDoorway(() => import('./CardTextFallback').then(module => module.CardTextFallback))

interface ChatSurfaceProps {
  message: ThreadMessageRecord
  components: ChatComponentName[] | undefined
  unsupportedCard?: boolean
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
  'AgentCard', 'SearchResults', 'Research', 'Outbox', 'Tickets', 'Specialists', 'Outcome', 'TicketWorkStarted',
])

/** A catalog node can read only the contribution of its enclosing message.
 * Presenters retain their authenticated queries, field state and action handlers. */
export function ChatMessageSurface({
  message, components = [], unsupportedCard, voiceCall, projectedReceipt, readOnly, content, displayText,
  isExternalAgent, transcriptAttachment, onOpenThread,
}: ChatSurfaceProps) {
  const { metadata, id } = message
  const { t } = useTranslation('channels')
  const tableEnabled = useCarriesTableCard(metadata)
  if (message.deletedAt || message.restricted) return null
  const investigationPlace = !projectedReceipt && !readOnly && !message.requiresConfirmation ? {
    messageId: id, threadId: message.threadId, rootMessageId: message.rootMessageId ?? id,
    agentId: message.agentId ?? undefined, principalUserId: message.onBehalfOfUserId ?? undefined,
    openReplies: onOpenThread,
  } : undefined
  const hasRecords = message.role === 'assistant' && !!metadata?.referenceList && !!readReferenceList(metadata)
  const doorway = components.includes('Mail') ? readMailSurfaceDoorway(metadata) : null
  const mailShowsEmails = doorway ? mailDoorwayShowsEmails(doorway) : false
  const mailPreview = doorway && (!projectedReceipt || mailShowsEmails)
  const replace = components.some(name => replacesText.has(name)
    || (name === 'RecordList' && hasRecords)
    || (name === 'Table' && tableEnabled) || (name === 'VoiceCall' && !!voiceCall) || (name === 'Mail' && mailPreview))
  const normalProse = replace ? null : content
  const prose = unsupportedCard && message.role === 'assistant' && !projectedReceipt ? (
    <Suspense fallback={normalProse}>
      <CardTextFallback message={message}>{displayText.trim() ? normalProse : null}</CardTextFallback>
    </Suspense>
  ) : normalProse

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
      case 'Approval': return <Suspense fallback={<CompactCardFallback />}>
        <ApprovalGate projectedReceipt={projectedReceipt} metadata={metadata} messageContent={prose} />
      </Suspense>
      case 'VoiceCall': {
        return voiceCall && (
          <Suspense fallback={<CompactCardFallback />}>
            <VoiceCallMessage
              compacted={voiceCall.compacted}
              content={displayText}
              partial={voiceCall.partial}
              endedFor={voiceCall.endedFor}
              transcriptAttachment={transcriptAttachment}
              transcriptAttachmentId={voiceCall.transcriptAttachmentId}
            />
          </Suspense>
        )
      }
      case 'IntegrationResults': return <Suspense fallback={<CompactCardFallback />}>
        <MessageUiCards metadata={metadata} isExternalAgent={isExternalAgent} />
      </Suspense>
      case 'DashboardWidgets': return readMessageEmbedIds(metadata).map(embedId => (
        <div className="mt-2" key={embedId}>
          <Suspense fallback={<EmbeddedWidgetFallback />}>
            <EmbeddedWidget embedId={embedId} surface="message" place={investigationPlace} />
          </Suspense>
        </div>
      ))
      case 'Dashboard': return <Suspense fallback={<DashboardFallback />}>
        <DashboardPresentation threadId={message.threadId}
          metadata={{ dashboardPresentation: metadata?.dashboardPresentation }} />
      </Suspense>
      case 'Tickets': {
        const tickets = readTaskListPresentation(metadata)
        return <Suspense fallback={tickets && <TicketListFallback count={tickets.taskIds.length} />}>
          <TaskListPresentation metadata={metadata} messageId={id} threadId={message.threadId} readOnly={readOnly}
            rootMessageId={message.rootMessageId ?? undefined} projectedReceipt={projectedReceipt} />
        </Suspense>
      }
      case 'RecordList': return hasRecords && <Suspense fallback={<CompactCardFallback />}>
        <ReferenceListPresentation messageId={id} metadata={metadata} />
      </Suspense>
      case 'ConnectComms': return !projectedReceipt && <Suspense fallback={<CompactCardFallback />}>
        <CommsConnectCard metadata={metadata} />
      </Suspense>
      case 'ConnectEmail': return !projectedReceipt && <Suspense fallback={<EmailConnectFallback />}>
        <EmailAccountConnectCard metadata={metadata} />
      </Suspense>
      case 'Mail': return mailPreview && (
        <Suspense fallback={mailShowsEmails ? <EmailCardFallback /> : <MailLauncherFallback />}>
          <MailSurfaceDoorwayChip projectedReceipt={projectedReceipt} messageId={id} metadata={metadata} />
        </Suspense>
      )
      case 'Permissions': return !projectedReceipt && <Suspense fallback={null}><ScopeRequestCard metadata={metadata} /></Suspense>
      case 'RuleReceipt': return <Suspense fallback={<CompactCardFallback />}>
        <AllowedByRuleCard metadata={metadata} />
      </Suspense>
      case 'AppSetup': return !projectedReceipt && <Suspense fallback={null}><AppSetupCard metadata={metadata} /></Suspense>
      case 'ContinueRun': return !projectedReceipt && <Suspense fallback={null}><RunStopContinue metadata={metadata} /></Suspense>
      case 'RestartRun': return !projectedReceipt && <Suspense fallback={null}><RunRestart metadata={metadata} /></Suspense>
      case 'AgentCard': return <Suspense fallback={<CompactCardFallback />}>
        <AgentCardMessage projectedReceipt={projectedReceipt} metadata={{ agentCard: metadata?.agentCard }} />
      </Suspense>
      case 'Outcome': return <Suspense fallback={<CompactCardFallback />}>
        <OutcomeJobMessage projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      case 'Specialists': return <Suspense fallback={<CompactCardFallback />}>
        <SpecialistTeamMessage metadata={metadata} />
      </Suspense>
      case 'SearchResults': return <Suspense fallback={<CompactCardFallback />}>
        <WebSearchResultsCard place={investigationPlace} projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      case 'Progress': return <Suspense fallback={<CompactCardFallback />}>
        <TodoProgressCard metadata={metadata} />
      </Suspense>
      case 'Handoff': return <Suspense fallback={<CompactCardFallback />}>
        <AgentHandoffDoorway metadata={metadata} />
      </Suspense>
      case 'Conversation': return <Suspense fallback={<CompactCardFallback />}>
        <ConversationCard metadata={metadata} />
      </Suspense>
      case 'Research': return <Suspense fallback={<ResearchCardFallback />}>
        <ResearchRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      // The notice's actions draw nothing until their run is read, so nothing holds their place.
      case 'ResearchNotice': return <Suspense fallback={null}>
        <ResearchNoticeActions projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      case 'Outbox': return <Suspense fallback={<CompactCardFallback />}>
        <OutboxRequestCard metadata={metadata} />
      </Suspense>
      case 'Table': return tableEnabled && <Suspense fallback={null}><TableCard metadata={metadata} /></Suspense>
      case 'WorkflowRun': return <Suspense fallback={<CompactCardFallback />}>
        <WorkflowRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      case 'WorkflowPreview': return <Suspense fallback={<CompactCardFallback />}>
        <WorkflowPreviewCard metadata={{ workflowPreview: metadata?.workflowPreview }} />
      </Suspense>
      case 'TicketWorkEvent': return null // This event owns the system row in ChannelMessageFeed.
      case 'TicketWorkStarted': return <Suspense fallback={<TicketListFallback count={1} />}>
        <TicketWorkStartedCard metadata={metadata} projectedReceipt={projectedReceipt} />
      </Suspense>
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
