import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../../lib/api-client'
import { useStartAgentConversation } from '../../../../facades/agents/hooks'
import { RAIL_POLL_MS, WATCHING_POLL_MS } from '../../../../facades/browser-cloud/hooks'
import { conversationListCadence } from './conversation-status'
import { useSidePanelGeometry } from '../../../../hooks/useSidePanelGeometry'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../../navigation/LocalBackContext'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { PhoneBackButton } from '../../../../navigation/PhoneBackButton'
import { useNativeBarHeader } from '../../../../navigation/useNativeBarHeader'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { SidePanelShell } from '../../channels/side-panel/SidePanelShell'
import { THREAD_PANEL_WIDTH_STORAGE_KEY } from '../../channels/thread-panel/thread-panel-layout'
import { AgentConversationList, conversationPath } from './AgentConversationList'
import { focusComposerState } from './conversation-intent'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { agentDisplayName } from '../agent-display-name'

/**
 * One width for the column whichever agent it is showing, so switching
 * conversations never moves a column the reader had already sized. It is its
 * own key rather than the browser panel's: the two are different columns and a
 * person sizes them for different things.
 */
const CONVERSATIONS_PANEL_WIDTH_STORAGE_KEY = 'nessie.agentConversationsPanelWidth'

/**
 * What the button says when it hands back the conversation you already have.
 *
 * The server refuses to stack a second empty conversation
 * (`startAgentConversation` → `reused`), and a refusal nobody can read is a
 * button that looks broken — so the row blinks and this says why, in the
 * agent's own voice.
 */
/** How long the nudge stands before the column goes quiet again. */
const NUDGE_VISIBLE_MS = 8_000

/**
 * The agent avatar inside a `sm` strip item (26px tall): large enough to be a
 * portrait rather than a dot, with the 4px of breathing room the item's own
 * padding does not give it.
 */
const STRIP_AVATAR_PX = 18

type AgentConversationsPanelProps = {
  /** Whose conversations the column is showing — one of `agents`. */
  agent: AgentRecord
  /**
   * Every agent this room's rail names. One of them renders exactly as before;
   * several put a strip under the header so the column can be pointed at any
   * of them without leaving the room.
   */
  agents: readonly AgentRecord[]
  /** The room the reader is standing in — where a new conversation is started. */
  activeChannelId: string | null
  /** The conversation on screen, marked in the list. */
  activeThreadId: string | null
  onClose: () => void
  onSelectAgent: (agentId: string) => void
}

/**
 * The agent's conversations, beside the one you are standing in.
 *
 * The same frame as the agent's browser panel (`AgentScreenPanel`) — same
 * shell, same breakpoints, same drag-resize, linked to the reply thread on its
 * left — because it answers the same shape of question and a second set of
 * panel mechanics would drift on the parts nobody looks at twice.
 *
 * The button above the list is the whole point of the column: this is where a
 * second, isolated conversation with the same agent is started. It is created
 * empty, in the room the reader is already in, and the caret lands in its
 * composer.
 *
 * In a room with several agents the column is about one of them at a time. The
 * strip that says which is `TabBar`, the admin's one single-select strip, so it
 * collapses into a dropdown in a narrow column instead of scrolling its own
 * options out of sight — and everything below it (the list, the new
 * conversation, the panel's accessible name) follows the selection.
 */
// The open column watches closely only while a listed row is running.
const openListCadence = (conversations: readonly { activeRun: unknown }[]): number =>
  conversationListCadence({ conversations, railPollMs: RAIL_POLL_MS, watchingPollMs: WATCHING_POLL_MS })

export const AgentConversationsPanel = ({
  activeChannelId,
  activeThreadId,
  agent,
  agents,
  onClose,
  onSelectAgent,
}: AgentConversationsPanelProps) => {
  const { t } = useTranslation('agentConversations')
  const { t: agentT } = useTranslation('agents')
  const navigate = useNavigate()
  const { token } = useAuthSession()
  const phoneLayout = useNavigationLayout() === 'single'
  // The reply thread stands immediately to this panel's left, and the handle
  // between them belongs to this panel. The hook links the two only while both
  // are on screen, so naming the thread's key costs nothing when there is no
  // thread.
  const geometry = useSidePanelGeometry(CONVERSATIONS_PANEL_WIDTH_STORAGE_KEY, {
    linkedLeftKey: THREAD_PANEL_WIDTH_STORAGE_KEY,
  })
  const startConversation = useStartAgentConversation()
  const [startError, setStartError] = useState<string | null>(null)
  /**
   * The conversation the button just pointed back at, and which press pointed
   * at it. The `press` count is what restarts the blink: pressing again on the
   * same conversation re-keys its row, so the animation plays from the top
   * instead of standing still on a class that never changed.
   */
  const [nudge, setNudge] = useState<{ conversationId: string; press: number } | null>(null)

  useEffect(() => {
    if (!nudge) return undefined
    const timer = window.setTimeout(() => setNudge(null), NUDGE_VISIBLE_MS)
    return () => window.clearTimeout(timer)
  }, [nudge])

  // On a single-column layout the panel is a route and the router owns Back;
  // this registration is for the layouts in between — a narrow tablet, where
  // the shell is `split` but the panel is a full-screen layer opened from the
  // rail — so a hardware Back or an edge swipe closes the panel rather than
  // the conversation under it.
  useLocalBack({
    active: true,
    id: 'chat-tool:conversations',
    label: t('panel.back'),
    onBack: onClose,
    priority: LOCAL_BACK_PRIORITY.chatToolPanel,
  })

  const { hidden: nativeBarOwnsHeader } = useNativeBarHeader({
    actions: [],
    back: { label: t('panel.back'), onBack: onClose },
    title: t('panel.title'),
  })

  const startNewConversation = () => {
    if (!activeChannelId || startConversation.isPending) return
    setStartError(null)
    startConversation.mutate(
      { agentId: agent.id, channelId: activeChannelId },
      {
        onError: (error: unknown) => {
          setStartError(formErrorMessage(error, t('panel.startFailed')))
        },
        onSuccess: (result) => {
          // Nothing was opened: this person's last conversation here has still
          // had nothing said in it, and that is the one that came back. Blink
          // its row and say so — a press that quietly did nothing would read
          // as a broken button.
          if (result.reused) {
            setNudge((previous) => ({
              conversationId: result.conversation.id,
              press: (previous?.press ?? 0) + 1,
            }))
          } else {
            setNudge(null)
          }
          // Already standing in it — the press before this one brought them
          // here — so there is nowhere to go and no second history entry to
          // leave behind on the way.
          if (result.conversation.id === activeThreadId) return
          // The reader is here to say the first thing, so the composer takes
          // the caret on arrival (`conversation-intent.ts`).
          void navigate(conversationPath(result.conversation), { state: focusComposerState() })
        },
      },
    )
  }

  return (
    <SidePanelShell
      ariaLabel={t('panel.withAgent', { name: agentDisplayName(agent, agentT) })}
      isClosing={false}
      onClose={onClose}
      panelWidth={geometry.panelWidth}
      persistPanelWidth={geometry.persistPanelWidth}
      resizePanel={geometry.resizePanel}
      resizePanelWithKeyboard={geometry.resizePanelWithKeyboard}
      viewportWidth={geometry.viewportWidth}
    >
      {nativeBarOwnsHeader ? null : (
        <header className="flex flex-shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-4 py-3">
          {phoneLayout ? (
            <PhoneBackButton label={t('panel.back')} onBack={onClose} />
          ) : null}
          <AgentAvatar agent={agent} size="xs" token={token} />
          <h2 className="flex-1 truncate text-sm font-semibold text-[color:var(--tx)]">
            {t('panel.title')}
          </h2>
          {phoneLayout ? null : (
            <button
              aria-label={t('panel.close')}
              className="admin-icon-button"
              onClick={onClose}
              type="button"
            >
              ×
            </button>
          )}
        </header>
      )}
      {agents.length > 1 ? (
        <div className="flex-shrink-0 border-b border-[color:var(--sep)] px-3 py-2">
          <TabBar
            ariaLabel={t('panel.agent')}
            items={agents.map((candidate) => ({
              icon: (
                <AgentAvatar agent={candidate} size={STRIP_AVATAR_PX} token={token} />
              ),
              label: candidate.name,
              testId: `chat-tool-agent-${candidate.id}`,
              value: candidate.id,
            }))}
            onChange={onSelectAgent}
            // It narrows the list under it rather than switching between
            // panels, so it announces as a set of choices, not as tabs.
            role="radiogroup"
            size="sm"
            value={agent.id}
          />
        </div>
      ) : null}
      <div className="flex-shrink-0 border-b border-[color:var(--sep)] p-3">
        <button
          className="admin-button admin-button-primary w-full"
          data-testid="start-agent-conversation"
          disabled={startConversation.isPending || activeChannelId === null}
          onClick={startNewConversation}
          type="button"
        >
          {startConversation.isPending ? t('starting') : t('newConversation')}
        </button>
        {startError ? (
          <Notice className="mt-2" role="alert" size="sm" tone="danger">
            {startError}
          </Notice>
        ) : null}
        {nudge ? (
          <Notice
            className="mt-2"
            data-testid="empty-conversation-nudge"
            role="status"
            size="sm"
            tone="info"
          >
            {t('panel.emptyNudge')}
          </Notice>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AgentConversationList
          activeChannelId={activeChannelId}
          activeThreadId={activeThreadId}
          agentId={agent.id}
          flash={nudge}
          refetchInterval={openListCadence}
        />
      </div>
    </SidePanelShell>
  )
}
