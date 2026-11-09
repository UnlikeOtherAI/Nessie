import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import type { AgentRecord, DirectBrowserSession } from '../../../lib/api-client'
import { useSidePanelGeometry } from '../../../hooks/useSidePanelGeometry'
import { browserCloudKeys } from '../../../facades/browser-cloud/keys'
import { useBrowserControl } from '../../../facades/browser-cloud/hooks'
import { LOCAL_BACK_PRIORITY, useLocalBack } from '../../../navigation/LocalBackContext'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { OverlayPortal } from '../../overlays/OverlayPortal'
import { useOverlay } from '../../overlays/useOverlay'
import { SidePanelShell } from '../../shared/SidePanelShell'
import { THREAD_PANEL_WIDTH_STORAGE_KEY } from '../channels/thread-panel/thread-panel-layout'
import { useRefreshAgentCard } from '../../../facades/agent-cards/hooks'
import { AgentScreenViewer } from './AgentScreenViewer'
import { BrowserHandoffBar, useBrowserHandoff } from './BrowserHandoffBar'
import { BrowserLastState } from './BrowserLastState'

/**
 * One width whichever face the column is wearing — the live viewer or the
 * idle card — so a browser starting up never moves a column the reader had
 * already sized.
 */
const SCREEN_PANEL_WIDTH_STORAGE_KEY = 'nessie.agentScreenPanelWidth'

const directSessionOf = (value: string | null): DirectBrowserSession | null =>
  value === 'personal' || value === 'team' || value === 'private' ? value : null

type AgentScreenPanelProps = {
  allowCookieImport?: boolean
  embedded?: boolean
  /**
   * The conversation's miniature asked for this browser in full screen —
   * opening it while the column is crowded out, or Take control, which also
   * claims the controls once it is there.
   */
  fullscreenRequest?: { claim: boolean; sessionId: string } | null
  /** The requested browser closed before it could be shown. */
  onFullscreenRequestHandled?: () => void
  /** Full screen covers the page, so the owner can hold the panel up for it. */
  onFullscreenChange?: (fullscreen: boolean) => void
  /** The live session to watch. `null` is the honest, common case: idle. */
  sessionId: string | null
  onClose: () => void
  /**
   * The agent whose browser this is; null for the person's own browser in
   * their conversation with themselves, which they open on a session they
   * pick and drive themselves.
   */
  agent: AgentRecord | null
  /** The conversation the column stands beside; the idle face reads through it. */
  threadId: string | null
}

/**
 * The agent's browser panel, beside the conversation.
 *
 * It reads exactly like a reply thread — same shell, same breakpoints, same
 * drag-resize — because it answers the same shape of question ("what is
 * happening over there") and a second set of panel mechanics would drift.
 * Tapping the expand control takes it full-screen, which is where a person
 * actually watches a browser.
 *
 * The tool rail's Browser button is persistent, so most of the time it is
 * pressed there is no session to watch — and "nothing to watch" is not
 * "nothing to know". Idle, the panel shows where the browser left off
 * (`BrowserLastState`: the tabs it was left with, what each showed, and the
 * window to tap). The swap is by session, so a browser starting up — the
 * agent's, or a person's — turns that into the live view with no further
 * thought from the caller.
 */
export const AgentScreenPanel = ({
  agent, sessionId, onClose, threadId, embedded = false, allowCookieImport = true,
  fullscreenRequest = null, onFullscreenChange, onFullscreenRequestHandled,
}: AgentScreenPanelProps) => {
  const { t } = useTranslation('browserCloud')
  // The reply thread stands immediately to this panel's left, and the handle
  // between them belongs to this panel. The hook links the two only while
  // both are on screen, so naming the thread's key costs nothing when there
  // is no thread.
  const geometry = useSidePanelGeometry(SCREEN_PANEL_WIDTH_STORAGE_KEY, {
    linkedLeftKey: THREAD_PANEL_WIDTH_STORAGE_KEY,
  })
  const phoneLayout = useNavigationLayout() === 'single'
  const queryClient = useQueryClient()
  const [fullscreen, setFullscreen] = useState(false)
  // The person's own browser opens on the session they pick; their personal
  // one first, because that is where their own agents find what they sign in.
  // An agent's sign-in card links here naming the session it needs
  // (`?session=`), and that choice is applied whenever the link is followed.
  const [searchParams] = useSearchParams()
  const linkedSession = directSessionOf(searchParams.get('session'))
  const [directSession, setDirectSession] = useState<DirectBrowserSession>(linkedSession ?? 'personal')
  useEffect(() => {
    if (linkedSession) setDirectSession(linkedSession)
  }, [linkedSession])
  // Held here rather than in the viewer, which is remounted by every trip in
  // and out of full screen. The claim used to unmount with it and hand the
  // keyboard straight back to the agent, so leaving full screen mid-sign-in
  // dropped the reader out of the browser they were typing into. The panel
  // outlives both faces, so the claim now follows the *session*.
  const control = useBrowserControl(sessionId)
  // A resume is "open it for me": the resumed session arrives a poll later,
  // and when *that* session — not whichever the thread lists first — is the
  // one on screen, the panel goes full screen and claims the controls, which
  // is the only container where a person can drive. Held as intent rather than
  // set directly, because full screen with no session yet is an empty layer.
  const [awaitingSessionId, setAwaitingSessionId] = useState<string | null>(null)
  const [claimForPerson, setClaimForPerson] = useState(false)
  // Take control pressed on the conversation's miniature: one claim, made
  // once full screen is up, whoever's run the browser is in.
  const [takeRequested, setTakeRequested] = useState(false)
  const takeRequestHandled = useCallback(() => setTakeRequested(false), [])
  useEffect(() => {
    if (awaitingSessionId !== null && sessionId === awaitingSessionId) {
      setFullscreen(true)
      setClaimForPerson(true)
      setAwaitingSessionId(null)
    }
  }, [awaitingSessionId, sessionId])
  // The miniature's request is applied once its session is the one on screen,
  // as a resume is; a request for a browser that has since closed is dropped.
  // The owner retires the request once full screen is up (`onFullscreenChange`).
  useEffect(() => {
    if (!fullscreenRequest) return
    if (fullscreenRequest.sessionId === sessionId) {
      setFullscreen(true)
      if (fullscreenRequest.claim) setTakeRequested(true)
    } else if (sessionId === null) onFullscreenRequestHandled?.()
  }, [fullscreenRequest, onFullscreenRequestHandled, sessionId])
  // A sign-in card's "Open computer" lands here: the agent's browser comes
  // back without a second press, and the same intent opens and claims it.
  const handoff = useBrowserHandoff({
    agentId: agent?.id ?? null, onResumed: setAwaitingSessionId, sessionId, threadId,
  })
  const refreshCard = useRefreshAgentCard()
  const handoffCardId = handoff?.cardId ?? null
  const handBackLabel = handoff
    ? t('handoff.handBackTo', { agent: handoff.agentName ?? t('common.agent') })
    : undefined
  // Ending the browser is the hand-back: the server presses the card, and the
  // reader goes back to the conversation, where the card now says so.
  const handedBack = useCallback(() => {
    if (handoffCardId === null) return
    refreshCard(handoffCardId)
    onClose()
  }, [handoffCardId, onClose, refreshCard])
  // The intent is retired when the *session* goes, not when full screen does:
  // a resumed browser is still the reader's to drive once it is a column
  // again, and dropping the intent on the way out was half of why shrinking
  // it looked like a browser that had stopped.
  useEffect(() => {
    if (sessionId === null) setClaimForPerson(false)
  }, [sessionId])
  // The rows behind the idle face change exactly when a session ends, and
  // the face would otherwise be served last time's tabs from the cache.
  const previousSessionId = useRef(sessionId)
  const agentId = agent?.id ?? null
  useEffect(() => {
    if (previousSessionId.current !== null && sessionId === null) {
      void queryClient.invalidateQueries({
        queryKey: agentId === null
          ? browserCloudKeys.directBrowserRoot(threadId ?? undefined)
          : browserCloudKeys.agentBrowserTabs(threadId ?? undefined, agentId),
      })
    }
    previousSessionId.current = sessionId
  }, [agentId, queryClient, sessionId, threadId])

  // The takeover is full-bleed rather than a centred card, so it is not the
  // shared `Dialog` — but it owes the same shared work every overlay does
  // once: Back registration, Escape, the focus trap, the modal layer and its
  // motion (docs/navigation/overview.md §7).
  const exitFullscreen = useCallback(() => setFullscreen(false), [])

  // Full screen exists to watch something. When the agent closes its browser
  // mid-watch the session goes away under us, and staying would leave a
  // full-bleed layer with a header over nothing — so it hands the reader back
  // to the column, which has an idle face to show.
  useEffect(() => {
    if (sessionId === null) setFullscreen(false)
  }, [sessionId])
  const overlay = useOverlay({
    id: 'agent-screen-fullscreen',
    kind: 'modal',
    label: t('navigation.exitFullscreen'),
    onClose: exitFullscreen,
    open: fullscreen,
  })
  useEffect(() => {
    onFullscreenChange?.(overlay.mounted)
  }, [onFullscreenChange, overlay.mounted])
  useEffect(() => () => onFullscreenChange?.(false), [onFullscreenChange])
  const finishHandover = () => {
    setClaimForPerson(false)
    overlay.requestClose()
    handedBack()
  }

  // One instance, two shapes: the modal full-screen layer and the side panel.
  // Each publishes its own Back and its own action, and the store updates the
  // entry in place, so switching between them swaps the bar with no extra
  // coordination.
  // On a single-column layout the panel is a route and the router owns Back;
  // this registration is for the layouts in between — a narrow tablet, where
  // the shell is `split` but the panel is a full-screen layer opened from the
  // rail — so a hardware Back or an edge swipe closes the panel rather than
  // the conversation under it. The full-screen layer registers its own at
  // modal priority, which outranks this one, so the two never fight.
  useLocalBack({
    active: !overlay.mounted,
    id: 'chat-tool:browser',
    label: t('navigation.backToConversation'),
    onBack: onClose,
    priority: LOCAL_BACK_PRIORITY.chatToolPanel,
  })

  const headerActions = [
    ...(sessionId === null ? [] : [{
      id: 'agent-screen-fullscreen-toggle', priority: 100, primary: true, selected: overlay.mounted,
      label: t(overlay.mounted ? 'navigation.exitFullscreen' : 'navigation.fullscreen'),
      onSelect: overlay.mounted ? overlay.requestClose : () => setFullscreen(true),
    }]),
    ...(!phoneLayout || overlay.mounted ? [{
      id: 'agent-screen-close', label: t('common.close'), priority: 10, onSelect: onClose,
    }] : []),
  ]
  const header = <ScreenHeader role="panel" actions={headerActions} backLabel={t('navigation.backToConversation')}
    flowOwnsBack onBack={onClose} title={t('common.browser')} />

  if (overlay.mounted) {
    return (
      <OverlayPortal>
        <div
          aria-label={t('common.browser')}
          aria-modal="true"
          className="fixed inset-0 flex flex-col bg-[color:var(--main)] pb-[env(safe-area-inset-bottom,0px)] pt-[env(safe-area-inset-top,0px)]"
          ref={overlay.panelRef}
          role="dialog"
          style={overlay.layerStyle}
          tabIndex={-1}
        >
          {header}
          {handoff ? <BrowserHandoffBar handoff={handoff} /> : null}
          {sessionId === null ? null : (
            <AgentScreenViewer
              agent={agent}
              claimOnLive={claimForPerson}
              onTakeRequestHandled={takeRequestHandled}
              takeRequested={takeRequested}
              control={control}
              doneLabel={handBackLabel}
              onDone={finishHandover}
              sessionId={sessionId}
              threadId={threadId}
              variant="fullscreen"
            />
          )}
        </div>
      </OverlayPortal>
    )
  }

  return (
    <SidePanelShell
      fill={embedded}
      ariaLabel={t('common.browser')}
      isClosing={false}
      onClose={onClose}
      panelWidth={geometry.panelWidth}
      persistPanelWidth={geometry.persistPanelWidth}
      resizePanel={geometry.resizePanel}
      resizePanelWithKeyboard={geometry.resizePanelWithKeyboard}
      viewportWidth={geometry.viewportWidth}
    >
      {header}
      {handoff ? <BrowserHandoffBar handoff={handoff} /> : null}
      {sessionId === null ? (
        <BrowserLastState
          allowCookieImport={allowCookieImport}
          agent={agent}
          direct={agent === null ? { onChange: setDirectSession, session: directSession } : undefined}
          onResumed={setAwaitingSessionId}
          opening={awaitingSessionId !== null}
          threadId={threadId}
        />
      ) : (
        <AgentScreenViewer
          agent={agent}
          control={control}
          sessionId={sessionId}
          threadId={threadId}
          variant="panel"
          doneLabel={handBackLabel}
          onDone={() => {
            setClaimForPerson(false)
            handedBack()
          }}
        />
      )}
    </SidePanelShell>
  )
}
