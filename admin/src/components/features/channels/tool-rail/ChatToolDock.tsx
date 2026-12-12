import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../../lib/api-client'
import { useAgentConversations } from '../../../../facades/agents/hooks'
import {
  RAIL_POLL_MS,
  WATCHING_POLL_MS,
  useThreadBrowserSessions,
} from '../../../../facades/browser-cloud/hooks'
import { useViewport } from '../../../../hooks/useViewport'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { LazyAgentScreenPanel, preloadAgentScreenPanel } from '../../browser-cloud/LazyAgentScreenPanel'
import { AgentConversationsPanel } from '../../agents/conversations/AgentConversationsPanel'
import { ChatBrowserPip } from './ChatBrowserPip'
import { ChatToolRail } from './ChatToolRail'
import {
  anyConversationRunning,
  availableChatTools,
  chatToolAgentsToWatch,
  chatToolColumnCrowded,
  chatToolDoorway,
  hasOtherRunningConversation,
  type ChatToolId,
} from './chat-tools'

export type ChatToolDockProps = {
  allowCookieImport?: boolean
  /** An owning drawer puts tool doorways in its header and tools fill it. */
  embedded?: boolean
  /**
   * The agents whose tools this room offers (`resolveChatToolAgents`), in the
   * order they were bound.
   */
  agents: readonly AgentRecord[]
  hideConversations: boolean
  /**
   * Which of them the column is about; the rail's state is keyed on it. Null
   * only in the viewer's conversation with themselves (`selfBrowser`).
   */
  selectedAgent: AgentRecord | null
  /**
   * The viewer's own conversation with themselves: the rail carries the
   * Browser alone, for the person's direct use with no agent involved.
   */
  selfBrowser?: boolean
  onSelectAgent: (agentId: string) => void
  /** The room the reader is standing in — where a new conversation is started. */
  activeChannelId: string | null
  /** The conversation on screen, so its own row is never the reason for a dot. */
  activeThreadId: string | null
  /**
   * A run is working in this conversation — when an agent is most likely to
   * open a browser, so the miniature looks for one sooner.
   */
  agentWorking?: boolean
  onClose: () => void
  onToggle: (tool: ChatToolId) => void
  openTool: ChatToolId | null
  /**
   * A reply thread or a presented dashboard already holds the right-hand
   * column.
   */
  otherPanelOpen: boolean
  /** Where the conversation sets aside room for the browser's miniature. */
  pipSlot?: HTMLElement | null
  /**
   * This tool is open because the URL says so, not because the rail was
   * pressed — the single-column doorway. A screen the reader navigated to is
   * never crowded out from under them.
   */
  routed: boolean
  threadId: string | null
}

type ConversationRunWatcherProps = {
  activeThreadId: string | null
  agentId: string
  enabled: boolean
  onChange: (agentId: string, running: boolean) => void
  refetchInterval: number
}

/**
 * One agent's conversations, watched for the rail's dot and drawing nothing.
 *
 * A room can hold several agents and the dot speaks for all of them, so the
 * read is one component per agent rather than a hook the dock could not call
 * in a loop. The selected agent's watcher shares its query key with the column
 * itself, so opening the column costs no second request.
 */
const ConversationRunWatcher = ({
  activeThreadId,
  agentId,
  enabled,
  onChange,
  refetchInterval,
}: ConversationRunWatcherProps) => {
  const conversations = useAgentConversations(agentId, { enabled, refetchInterval })
  const running = hasOtherRunningConversation(conversations.data, activeThreadId)

  useEffect(() => {
    onChange(agentId, running)
  }, [agentId, onChange, running])

  return null
}

/** The Browser column is the one tool whose code is not already here. */
const preloadChatToolColumn = (tool: ChatToolId) => {
  if (tool === 'browser') preloadAgentScreenPanel()
}

/**
 * The tool rail and the column it opens, as two siblings of the conversation.
 *
 * They are ordinary flex children rather than a layer over the chat: on a wide
 * screen the row reads menu · conversation · reply thread · tool column · rail,
 * and every one of them keeps its own width. On a single-column layout the
 * rail is not drawn at all — `chatToolDoorway` hands the tools to the
 * conversation header there — and the column, which is `SidePanelShell`,
 * becomes a full screen with its own Back.
 */
export const ChatToolDock = ({
  allowCookieImport = true,
  embedded = false,
  activeChannelId,
  activeThreadId,
  agentWorking = false,
  agents,
  hideConversations,
  onClose,
  onSelectAgent,
  onToggle,
  openTool,
  otherPanelOpen,
  pipSlot = null,
  routed,
  selectedAgent,
  selfBrowser = false,
  threadId,
}: ChatToolDockProps) => {
  const { t } = useTranslation('channels')
  const layout = useNavigationLayout()
  const single = embedded || layout === 'single'
  const { atLeast } = useViewport()
  // This is the API's projection of the explicit browser_open grant, stated
  // once in the tool table: the Browser dock must use the same fact as the
  // Tools page — a missing grant is an unavailable capability, never a browser
  // read that failed. In a room with several agents there is no browser at
  // all, because there is no answer to "whose".
  const tools = useMemo(
    () => availableChatTools(agents, hideConversations, selfBrowser),
    [agents, hideConversations, selfBrowser],
  )
  const browserEnabled = tools.some((tool) => tool.id === 'browser')
  const conversationsEnabled = tools.some((tool) => tool.id === 'conversations')
  // A thread and a tool cannot both stand in a narrow window
  // (`chatToolColumnCrowded`): the rail says so and stays pressable the moment
  // there is room. It does *not* close the tool, because a window resize is
  // not a decision and must not erase what the reader chose.
  const crowded = chatToolColumnCrowded({ otherPanelOpen, roomForBoth: atLeast['2xl'], routed })
  // Full screen covers everything, so it never needs the column's room: a
  // request from the miniature (Take control, or opening it while the column
  // is crowded out) and a full screen already open both hold the panel up.
  const [fullscreenRequest, setFullscreenRequest] = useState<{ claim: boolean; sessionId: string } | null>(null)
  const [panelFullscreen, setPanelFullscreen] = useState(false)
  const browserOpen = browserEnabled && openTool === 'browser'
    && (!crowded || panelFullscreen || fullscreenRequest !== null)
  // Retired only once full screen is up, so a crowded column is never
  // dropped in the moment between the request and the full screen.
  useEffect(() => {
    if (panelFullscreen) setFullscreenRequest(null)
  }, [panelFullscreen])
  const clearFullscreenRequest = useCallback(() => setFullscreenRequest(null), [])
  // Existing conversation links keep working after the DM doorway moves.
  const conversationsOpen = selectedAgent !== null
    && (conversationsEnabled || routed) && openTool === 'conversations' && !crowded

  // Watching wants a fresh answer; a rail dot does not, and a layout with no
  // rail wants none at all. Both callers share one query key, so a
  // conversation with the column open polls once, quickly.
  // While a run works here, the miniature has to appear when its browser
  // does; at rest the rail's dot can afford to be a little behind.
  const sessions = useThreadBrowserSessions(threadId, {
    enabled: browserEnabled && (browserOpen || !single),
    refetchInterval: browserOpen || agentWorking ? WATCHING_POLL_MS : RAIL_POLL_MS,
  })
  // This agent's session, not the newest in the thread: the panel is per
  // agent, and a room with several agents must not hand one agent's browser
  // to another's panel — or claim it for a person who resumed a different one.
  // In the self-conversation it is the person's own, the one with no agent.
  const ownerAgentId = selfBrowser ? null : selectedAgent?.id
  const liveSessionId =
    sessions.data?.sessions.find((row) => row.agentId === ownerAgentId)?.id ?? null
  // A live browser is one press from its panel — the miniature's Open and Take
  // control — so the panel's code is fetched as soon as there is one.
  useEffect(() => {
    if (liveSessionId !== null) preloadAgentScreenPanel()
  }, [liveSessionId])

  // "Something is happening *elsewhere*", for every agent the rail names — a
  // room's second agent running a job is exactly what the dot is for. Past
  // `CHAT_TOOL_AGENT_WATCH_LIMIT` only the selected agent is polled: the dot is
  // a hint, and a dozen agents must not become a dozen requests per tick.
  const watched = useMemo(
    () => conversationsEnabled && selectedAgent ? chatToolAgentsToWatch(agents, selectedAgent.id) : [],
    [agents, conversationsEnabled, selectedAgent],
  )
  const [runningByAgentId, setRunningByAgentId] = useState<Record<string, boolean>>({})
  const reportRunning = useCallback((agentId: string, running: boolean) => {
    setRunningByAgentId((current) =>
      current[agentId] === running ? current : { ...current, [agentId]: running },
    )
  }, [])
  const otherConversationRunning = conversationsEnabled && anyConversationRunning(runningByAgentId, agents)

  const liveTools = useMemo(() => {
    const live = new Set<ChatToolId>()
    if (liveSessionId !== null) live.add('browser')
    if (otherConversationRunning) live.add('conversations')
    return live
  }, [liveSessionId, otherConversationRunning])

  return (
    <>
      {watched.map((agent) => (
        <ConversationRunWatcher
          activeThreadId={activeThreadId}
          agentId={agent.id}
          enabled={conversationsOpen || !single}
          key={agent.id}
          onChange={reportRunning}
          refetchInterval={conversationsOpen ? WATCHING_POLL_MS : RAIL_POLL_MS}
        />
      ))}
      {conversationsOpen && selectedAgent ? (
        <AgentConversationsPanel
          activeChannelId={activeChannelId}
          activeThreadId={activeThreadId}
          agent={selectedAgent}
          agents={agents}
          onClose={onClose}
          onSelectAgent={onSelectAgent}
        />
      ) : null}
      {browserOpen ? (
        <LazyAgentScreenPanel
          allowCookieImport={allowCookieImport}
          embedded={embedded}
          agent={selectedAgent}
          fullscreenRequest={fullscreenRequest}
          onClose={onClose}
          onFullscreenChange={setPanelFullscreen}
          onFullscreenRequestHandled={clearFullscreenRequest}
          sessionId={liveSessionId}
          threadId={threadId}
        />
      ) : null}
      {browserEnabled && !single ? (
        <ChatBrowserPip
          agentName={selfBrowser ? null : selectedAgent?.name ?? null}
          liveSessionId={liveSessionId}
          onOpen={() => {
            if (liveSessionId !== null && crowded) setFullscreenRequest({ claim: false, sessionId: liveSessionId })
            if (openTool !== 'browser') onToggle('browser')
          }}
          onTakeControl={(sessionId) => {
            setFullscreenRequest({ claim: true, sessionId })
            if (openTool !== 'browser') onToggle('browser')
          }}
          panelOpen={browserOpen}
          slot={pipSlot}
        />
      ) : null}
      {/*
        One rule decides which control carries the tools, so the rail standing
        down on a phone is the same statement as the header picking them up:
        they can neither double up nor both vanish.
      */}
      {tools.length > 0 && chatToolDoorway({ hasToolAgents: true, single }) === 'rail' ? (
        <ChatToolRail
          blockedReason={crowded ? t('child.toolRail.crowdedReason') : null}
          liveTools={liveTools}
          onPreload={preloadChatToolColumn}
          onToggle={onToggle}
          openTool={crowded ? null : openTool}
          tools={tools}
        />
      ) : null}
    </>
  )
}
