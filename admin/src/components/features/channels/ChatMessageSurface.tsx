import { Fragment, lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  chartIntervalLabel, readInvestigation, readMessageEmbedIds, readReferenceList, readTaskListPresentation,
  type ChatComponentName, type readVoiceCallRecord,
} from '@nessie/schemas'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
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
import { mailDoorwayShowsEmails, readMailSurfaceDoorway } from './mail-surface-doorway'
import {
  DashboardFallback, EmailCardFallback, EmailConnectFallback, EmbeddedWidgetFallback, MailLauncherFallback,
  ResearchCardFallback, TicketListFallback,
} from './message-card-fallbacks'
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
import { OutboxRequestCard } from '../comms/outbox/OutboxRequestCard'
import { ReferenceListPresentation } from './ReferenceListPresentation'
import { CardTextFallback } from './CardTextFallback'
// A card that brings another feature with it loads with the first message that
// shows one (docs/standards/admin/first-load.md): the ticket list, the
// started-work card and the board cards they draw, the mail reader and composer, the mailbox connection form,
// research and dashboards. Each has a fallback of its own waiting shape, so the
// feed does not move when the code arrives.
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
  const prose = unsupportedCard && message.role === 'assistant' && !projectedReceipt
    ? <CardTextFallback message={message}>{displayText.trim() ? normalProse : null}</CardTextFallback>
    : normalProse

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
        return voiceCall && (
          <VoiceCallMessage
            compacted={voiceCall.compacted}
            content={displayText}
            partial={voiceCall.partial}
            endedFor={voiceCall.endedFor}
            transcriptAttachment={transcriptAttachment}
            transcriptAttachmentId={voiceCall.transcriptAttachmentId}
          />
        )
      }
      case 'IntegrationResults': return <MessageUiCards metadata={metadata} isExternalAgent={isExternalAgent} />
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
      case 'RecordList': return hasRecords && <ReferenceListPresentation messageId={id} metadata={metadata} />
      case 'ConnectComms': return !projectedReceipt && <CommsConnectCard metadata={metadata} />
      case 'ConnectEmail': return !projectedReceipt && <Suspense fallback={<EmailConnectFallback />}>
        <EmailAccountConnectCard metadata={metadata} />
      </Suspense>
      case 'Mail': return mailPreview && (
        <Suspense fallback={mailShowsEmails ? <EmailCardFallback /> : <MailLauncherFallback />}>
          <MailSurfaceDoorwayChip projectedReceipt={projectedReceipt} messageId={id} metadata={metadata} />
        </Suspense>
      )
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
      case 'Research': return <Suspense fallback={<ResearchCardFallback />}>
        <ResearchRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      // The notice's actions draw nothing until their run is read, so nothing holds their place.
      case 'ResearchNotice': return <Suspense fallback={null}>
        <ResearchNoticeActions projectedReceipt={projectedReceipt} metadata={metadata} />
      </Suspense>
      case 'Outbox': return <OutboxRequestCard metadata={metadata} />
      case 'Table': return tableEnabled && <Suspense fallback={null}><TableCard metadata={metadata} /></Suspense>
      case 'WorkflowRun': return <WorkflowRunCard projectedReceipt={projectedReceipt} metadata={metadata} />
      case 'WorkflowPreview': return <WorkflowPreviewCard metadata={{ workflowPreview: metadata?.workflowPreview }} />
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
