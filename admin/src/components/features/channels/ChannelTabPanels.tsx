import { Suspense, useEffect, type ComponentProps } from 'react'
import { useConversation } from '../../../facades/threads/conversation'
import { lazyDoorway, preloadWhenIdle } from '../../../hooks/lazy-doorway'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../lib/api-client'
import type { SkeletonVariant } from '../../primitives/Skeleton'
import { RouteLoading } from '../../shared/RouteLoading'
import { ChannelTabBar } from './ChannelTabBar'
import { currentDmConversation, type ChannelTab } from './channel-tabs'
import type { ConversationMoveDoorway } from './move-conversation-updates'
import { ChannelFilesPlaceholder } from './panels/ChannelFilesSkeleton'

// Each section's code loads when its tab is opened, not with the conversation
// (docs/standards/admin/first-load.md). Messages is the conversation itself
// and stays in the surface.
const ChannelAutomationsPanel = lazyDoorway(() =>
  import('./ChannelAutomationsPanel').then((module) => module.ChannelAutomationsPanel))
const ChannelFilesPanel = lazyDoorway(() =>
  import('./panels/ChannelFilesPanel').then((module) => module.ChannelFilesPanel))
const AgentTodosTab = lazyDoorway(() =>
  import('../agents/todos/AgentTodosTab').then((module) => module.AgentTodosTab))
const AgentTriggerPanel = lazyDoorway(() =>
  import('../agents/AgentTriggerPanel').then((module) => module.AgentTriggerPanel))
const ChannelAgentsPanel = lazyDoorway(() =>
  import('./panels/ChannelAgentsPanel').then((module) => module.ChannelAgentsPanel))
// A project conversation's Tickets: the agent's conversation list, narrowed by
// the server to its ticket work in that project, wherever that lives.
const AgentConversationList = lazyDoorway(() =>
  import('../agents/conversations/AgentConversationList').then((module) => module.AgentConversationList))

const PANEL_BY_TAB: Partial<Record<ChannelTab, { preload: () => void }>> = {
  agents: ChannelAgentsPanel,
  automations: ChannelAutomationsPanel,
  files: ChannelFilesPanel,
  tickets: AgentConversationList,
  'to-dos': AgentTodosTab,
  triggers: AgentTriggerPanel,
}

/**
 * The conversation's tab strip. Reaching it with the pointer or with focus
 * starts loading the panels it offers, so a press finds its panel's code
 * already there; the arrow keys select as they move, so a keyboard needs every
 * offered panel, not only the tab it landed on. Files (in every conversation)
 * and To-dos (what a conversation with an agent is opened for) also load in
 * the background once the conversation is up, for a touch screen, which has no
 * hover to announce a press.
 */
export const ChannelTabStrip = (props: ComponentProps<typeof ChannelTabBar>) => {
  const { showAgentsTab, showAutomationsTab, showTicketsTab, showTodosTab, showTriggersTab } = props
  useEffect(() => { preloadWhenIdle(ChannelFilesPanel) }, [])
  useEffect(() => {
    if (showTodosTab) preloadWhenIdle(AgentTodosTab)
  }, [showTodosTab])
  const preloadOffered = () => {
    ChannelFilesPanel.preload()
    if (showTodosTab) AgentTodosTab.preload()
    if (showTicketsTab) AgentConversationList.preload()
    if (showTriggersTab) AgentTriggerPanel.preload()
    if (showAutomationsTab) ChannelAutomationsPanel.preload()
    if (showAgentsTab) ChannelAgentsPanel.preload()
  }
  return (
    // No box of its own: the strip stays the column's child it always was.
    <div className="contents" onFocus={preloadOffered} onPointerEnter={preloadOffered}>
      <ChannelTabBar {...props} />
    </div>
  )
}

/**
 * A section's pane while its code loads: the shared loading skeleton at the
 * inset the panel draws its own first read at, so nothing moves when the panel
 * takes over.
 */
const PanelLoading = ({ className, variant = 'list' }: { className: string; variant?: SkeletonVariant }) => (
  <div className={className}>
    <RouteLoading variant={variant} />
  </div>
)

interface ChannelTabPanelsProps {
  visibleActiveTab: ChannelTab
  isPersonalAssistantConversation: boolean
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  agentMap: ReadonlyMap<string, AgentRecord>
  boundAgents: AgentRecord[]
  // The single agent this conversation is with, when there is one. Its To-dos
  // and Triggers sections hang off it, and a conversation that has one has no
  // Agents roster.
  conversationAgent: AgentRecord | null
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  currentUserId: string
  /** The project whose ticket work the Tickets section lists. */
  ticketsProjectId: string | null
  triggersTabAvailable: boolean
  /** The surface's one move, offered again beside what reports here on the Triggers tab. */
  conversationMove: ConversationMoveDoorway | null
  onCreateAgent: () => void
}

/**
 * Routes the conversation's non-message sections to their panel. Each section
 * is its own file: they answer different questions, and the agent-shaped ones
 * (To-dos, Triggers) render the very components `/admin/agents/:id` renders
 * rather than a channel-flavoured copy.
 *
 * Every panel stands in a `Suspense` of its own that is mounted with its tab,
 * so opening a tab shows that tab's pane at once (its placeholder until the
 * code is there) and never holds the previous tab on screen.
 */
export const ChannelTabPanels = ({
  visibleActiveTab,
  isPersonalAssistantConversation,
  activeChannel,
  activeThreadId,
  agentMap,
  boundAgents,
  conversationAgent,
  personalAssistantPresences,
  currentUserId,
  ticketsProjectId,
  triggersTabAvailable,
  conversationMove,
  onCreateAgent,
}: ChannelTabPanelsProps) => {
  // A section the address names (a link, a reload, Back) starts loading with
  // the conversation rather than once its channel and agent have been read.
  useEffect(() => { PANEL_BY_TAB[visibleActiveTab]?.preload() }, [visibleActiveTab])
  // The conversation's record, as `useChannelTab` read it (the same cached
  // key): in a conversation of the DM person's own, the Triggers section
  // lists what reports there and their triggers, read-only.
  const conversation = useConversation(visibleActiveTab === 'triggers' && activeThreadId
    && activeThreadId !== activeChannel?.defaultThreadId ? activeThreadId : undefined)
  const ownConversation = !conversation.isError
    && currentDmConversation(activeChannel, activeThreadId, conversationAgent, conversation.data) !== null

  // A link can name Triggers before we know whose list it would read. In
  // particular, a built-in may only expose the conversation's sources.
  if (visibleActiveTab === 'triggers' && !triggersTabAvailable) {
    return <PanelLoading className="p-5" />
  }
  return (
    <>
      {visibleActiveTab === 'automations' && activeChannel ? (
        <Suspense fallback={<PanelLoading className="p-5" />}>
          <ChannelAutomationsPanel channelId={activeChannel.id} />
        </Suspense>
      ) : null}

      {visibleActiveTab === 'tickets' && conversationAgent && ticketsProjectId ? (
        <div data-testid="channel-tickets-panel">
          <Suspense fallback={<PanelLoading className="p-4" />}>
            <AgentConversationList activeChannelId={activeChannel?.id ?? null} activeThreadId={activeThreadId}
              agentId={conversationAgent.id} presentation="panel" showAllRooms
              shape={{ kind: 'tickets', projectId: ticketsProjectId }} />
          </Suspense>
        </div>
      ) : null}

      {visibleActiveTab === 'files' ? (
        <Suspense fallback={<ChannelFilesPlaceholder />}>
          <ChannelFilesPanel agent={conversationAgent} channel={activeChannel} />
        </Suspense>
      ) : null}

      {visibleActiveTab === 'to-dos' && conversationAgent ? (
        <div className="flex h-full min-h-0 flex-1 flex-col" data-testid="channel-todos-panel">
          {/* The panel is a page body, which holds a `detail` placeholder at
              this inset while its first read is in flight (`PageArrival`). */}
          <Suspense fallback={<PanelLoading className="px-[var(--page-gutter)] py-5" variant="detail" />}>
            <AgentTodosTab agent={conversationAgent}
              privateHome={activeChannel?.type === 'dm' && activeChannel.visibility === 'private'
                && !activeChannel.isGroupDm && !activeChannel.dmUserId} />
          </Suspense>
        </div>
      ) : null}

      {visibleActiveTab === 'triggers' && conversationAgent ? (
        <div className="p-5" data-testid="channel-triggers-panel">
          <Suspense fallback={<PanelLoading className="py-8" />}>
            <AgentTriggerPanel agent={conversationAgent} channelId={activeChannel?.id}
              conversationMove={conversationMove}
              ownConversation={ownConversation} threadId={activeThreadId ?? undefined}
              dashboardId={activeChannel?.dashboardId ?? undefined} />
          </Suspense>
        </div>
      ) : null}

      {visibleActiveTab === 'agents' ? (
        <Suspense fallback={<PanelLoading className="p-5" />}>
          <ChannelAgentsPanel
            activeChannel={activeChannel}
            agents={Array.from(agentMap.values())}
            boundAgents={boundAgents}
            currentUserId={currentUserId}
            isPersonalAssistantConversation={isPersonalAssistantConversation}
            personalAssistantPresences={personalAssistantPresences}
            onCreateAgent={onCreateAgent}
          />
        </Suspense>
      ) : null}
    </>
  )
}
