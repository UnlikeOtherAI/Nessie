import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BROWSER_VIEWPORT_PRESETS } from '@nessie/schemas'
import {
  useCloudBrowserSession,
  useEndResumedSession,
  useKeepBrowserAlive,
  useSendBrowserHome,
  useSetAgentBrowserViewport,
  useSetCloudBrowserSessionViewport,
  type BrowserControl,
  type HumanBrowserInput,
} from '../../../facades/browser-cloud/hooks'
import { ApiClientError } from '@nessie/client-core'
import { browserCountdown } from './session-countdown'
import { TeamShareConfirmDialog } from './DirectBrowserSession'
import { BrowserPreviewStatus } from './browser-preview-status'
import { BrowserNavigationControls } from './BrowserNavigationControls'
import { BrowserCanvasSurface } from './BrowserCanvasSurface'
import { useBrowserCanvas } from './useBrowserCanvas'
import { Pill } from '../../primitives/Pill'
type AgentScreenViewerProps = {
  sessionId: string
  variant: 'panel' | 'fullscreen'
  /** A resumed browser the person asked to drive: claimed once it is live. */
  claimOnLive?: boolean
  /**
   * Take control was pressed elsewhere — the conversation's miniature. One
   * claim, whoever's run the browser is in, unless another person holds it;
   * `onTakeRequestHandled` retires the request so a later visit never repeats it.
   */
  takeRequested?: boolean
  onTakeRequestHandled?: () => void
  threadId?: string | null
  onDone?: () => void
  /** What Done is called while a sign-in card waits: "Hand back to <agent>". */
  doneLabel?: string | undefined
  /** Null or absent for the person's own browser, which has no agent. */
  agent?: { id: string; visibility?: 'team' | 'private' } | null
  control: BrowserControl
}
/**
 * The one remote-browser viewer for the panel and fullscreen surface.
 *
 * Browserbase never renders in this document. Nessie fetches a short-lived
 * screenshot through the authenticated API and forwards a controller's closed
 * set of gestures over its sealed server-side CDP connection. This makes the
 * visible canvas genuinely read-only for observers instead of relying on CSS
 * to make an interactive provider URL look harmless.
 */
export const AgentScreenViewer = ({
  agent,
  claimOnLive = false,
  control,
  doneLabel,
  onDone,
  onTakeRequestHandled,
  takeRequested = false,
  sessionId,
  threadId = null,
  variant,
}: AgentScreenViewerProps) => {
  const { t } = useTranslation('browserCloud')
  const session = useCloudBrowserSession(sessionId)
  const { refetch: refetchSession } = session
  const resumed = session.data?.runId === null
  const live = session.data?.status === 'active' || session.data?.status === 'allocating'
  // The socket can discover a lease expiry before the ordinary detail query
  // polls. Refreshing it on close gives an expired owner Take control rather
  // than a dead Reconnect affordance.
  const canvas = useBrowserCanvas(sessionId, { live, onClosed: () => void refetchSession() })
  const { inputStopped } = canvas
  const endResumed = useEndResumedSession(threadId, agent?.id ?? null)
  const sendHome = useSendBrowserHome()
  const keepAlive = useKeepBrowserAlive(sessionId)
  const setViewport = useSetAgentBrowserViewport(threadId, agent?.id ?? null)
  const setSessionViewport = useSetCloudBrowserSessionViewport(sessionId)
  const claimed = useRef(false)
  const [address, setAddress] = useState('')
  const editingAddress = useRef(false)
  useEffect(() => {
    if (canvas.pageUrl !== null && !editingAddress.current) setAddress(canvas.pageUrl)
  }, [canvas.pageUrl])
  const [now, setNow] = useState(() => Date.now())
  const countdownFor = resumed ? session.data?.expiresAt : null
  // The person's own browser, from their conversation with themselves.
  const direct = session.data?.agentId === null
  const owner = direct ? t('direct.you') : session.data?.agentName ?? t('common.agent')
  // A sign-in on the team session is saved for every agent of the team, so the
  // person says so before they take its controls — once per session.
  const [askTeamShare, setAskTeamShare] = useState(false)
  const needsTeamShare = direct && session.data?.sessionKind === 'team' && !control.teamShareConfirmed
  // The screenshot HTTP fallback is intentionally preview-only. Human input
  // needs the fresh per-viewer WebSocket, which pins the CDP target while the
  // server rechecks the current lease for every command.
  const canDrive = session.data?.viewerMode === 'controller'
    && session.data?.canControl === true
    && control.controlling && live && canvas.connected && !inputStopped
  const viewport = canvas.viewport ?? session.data?.viewport ?? null
  const presetId = viewport === null
    ? null
    : BROWSER_VIEWPORT_PRESETS.find(({ viewport: option }) =>
      option.width === viewport.width && option.height === viewport.height,
    )?.id ?? null
  useEffect(() => {
    if (!countdownFor) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [countdownFor])
  const countdown = browserCountdown(countdownFor, now)
  const { take } = control
  useEffect(() => {
    const shouldClaim = session.data?.canControl === true
      && session.data?.runId === null
      && claimOnLive
    if (!shouldClaim || claimed.current || session.data?.status !== 'active'
      || session.data.controlledByUserId) return
    claimed.current = true
    if (needsTeamShare) setAskTeamShare(true)
    else take()
  }, [claimOnLive, needsTeamShare, session.data, take])
  // The server refuses an unconfirmed team sign-in wherever it is attempted;
  // that refusal is answered with the same question.
  useEffect(() => {
    if (control.error instanceof ApiClientError && control.error.code === 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED') {
      setAskTeamShare(true)
    }
  }, [control.error])
  const requestTake = (): void => {
    if (needsTeamShare) setAskTeamShare(true)
    else control.take()
  }
  // Runs after every render until the request is retired, which it is the
  // moment the browser can be claimed, so it acts exactly once.
  useEffect(() => {
    if (!takeRequested || session.data?.status !== 'active' || session.data.canControl !== true) return
    onTakeRequestHandled?.()
    const heldByAnother = session.data.controlLeaseActive && session.data.viewerMode !== 'controller'
    if (!heldByAnother && !control.controlling) requestTake()
  })
  const submit = (input: HumanBrowserInput): void => {
    if (canDrive) canvas.send(input)
  }
  const navigate = (): void => {
    const url = address.trim()
    if (!url) return
    try {
      if (new URL(url).protocol !== 'https:') return
      submit({ type: 'navigate', url })
    } catch { /* the compact field accepts only complete HTTPS addresses */ }
  }
  const previewStatus = !live
    ? t('viewer.status.closed')
    : session.data?.canControl === false
      ? t('viewer.status.viewOnly')
    : inputStopped && session.data?.controlLeaseActive && session.data?.viewerMode === 'controller'
      ? t('viewer.status.connectionStopped')
    : inputStopped
        ? t('viewer.status.controlExpired')
      : session.data?.viewerMode === 'controller' && control.controlling && !canvas.connected
        ? t('viewer.status.reconnecting')
      : canDrive
      ? t('viewer.status.driving')
      : session.data?.viewerMode === 'controller'
        ? t('viewer.status.controlsPaused')
      : session.data?.controlledByUserId
        ? t('viewer.status.someoneDriving')
        : t('viewer.status.takeControl')
  const emptyState = session.isLoading
    ? t('viewer.empty.connecting')
    : !live
      ? t('viewer.empty.closed')
      : canvas.pictureFailed
        ? t('viewer.empty.refreshFailed')
        : t('viewer.empty.preparing')
  const screenshotUrl = canvas.picture
  const claimFailed = claimOnLive && claimed.current && !control.controlling && control.error !== null
  // The window is the browser's, and another owner may be in it: the server
  // keeps the size until this person is the browser's only one.
  const resizeShared = setSessionViewport.error instanceof ApiClientError
    && setSessionViewport.error.code === 'CLOUD_BROWSER_SHARED'
  const heldByAnotherPerson = session.data?.controlLeaseActive === true
    && session.data.viewerMode !== 'controller'
  const viewerHasLiveLease = session.data?.controlLeaseActive === true
    && session.data.viewerMode === 'controller'
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <span className="truncate text-sm font-medium text-[color:var(--tx)]">
          {owner}
        </span>
        {direct && session.data ? (
          <Pill size="sm" tone="muted">{t(`direct.session.${session.data.sessionKind}`)}</Pill>
        ) : null}
        {variant === 'fullscreen' ? (
          <>
            <Pill size="sm" tone={live ? 'success' : 'muted'}>{t(live ? 'viewer.pillLive' : 'viewer.pillClosed')}</Pill>
            {viewerHasLiveLease ? (
              <Pill size="sm" tone="warning">
                {canDrive ? t('viewer.status.driving') : t('viewer.controlPaused')}
              </Pill>
            ) : null}
          </>
        ) : null}
        {live ? (
          <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {variant === 'fullscreen' ? (
              <BrowserNavigationControls
                address={address}
                canDrive={canDrive}
                homePending={sendHome.isPending}
                onAddressBlur={() => {
                  // Leaving the field without going anywhere puts the page's
                  // own address back, as the next frame always used to.
                  editingAddress.current = false
                  if (canvas.pageUrl !== null) setAddress(canvas.pageUrl)
                }}
                onAddressChange={setAddress}
                onAddressFocus={() => { editingAddress.current = true }}
                onBack={() => submit({ type: 'back' })}
                onForward={() => submit({ type: 'forward' })}
                onHome={() => sendHome.mutate(sessionId, {
                  onSuccess: ({ url }) => submit({ type: 'navigate', url }),
                })}
                onNavigate={navigate}
                onReload={() => submit({ type: 'reload' })}
                onSwitchTab={(targetId) => submit({ type: 'switch_tab', targetId })}
                onViewport={(nextViewport) => {
                  if (direct) setSessionViewport.mutate(nextViewport)
                  else setViewport.mutate(nextViewport)
                }}
                presetId={presetId}
                tabs={canvas.tabs}
                viewport={viewport}
                viewportDisabled={direct
                  ? !canDrive || setSessionViewport.isPending
                  : setViewport.isPending}
              />
            ) : null}
            {direct && resumed && canDrive ? (
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={control.pending} onClick={() => control.handBack(onDone)} type="button">
                {t('viewer.handBack')}
              </button>
            ) : null}
            {resumed && canDrive ? (
              <button className="admin-button admin-button-primary admin-button-compact" disabled={endResumed.isPending} onClick={() => endResumed.mutate(sessionId, { onSuccess: onDone })} type="button">
                {endResumed.isPending ? t('viewer.saving') : doneLabel ?? t('viewer.done')}
              </button>
            ) : session.data?.canControl ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={control.pending || heldByAnotherPerson}
                onClick={() => {
                  if (canDrive) control.handBack()
                  else if (viewerHasLiveLease && control.controlling) canvas.reconnect()
                  else {
                    canvas.resumeInput()
                    requestTake()
                  }
                }}
                type="button"
              >
                {canDrive ? t('viewer.handBack') : viewerHasLiveLease && control.controlling
                  ? t('viewer.reconnect') : t('viewer.takeControl')}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className={variant === 'panel'
        ? 'relative mx-3 mb-3 aspect-[16/10] flex-none overflow-hidden bg-[color:var(--bg2)]'
        : 'relative min-h-0 flex-1 overflow-hidden bg-[color:var(--bg2)]'}>
        {screenshotUrl ? (
          <BrowserCanvasSurface
            canDrive={canDrive}
            label={direct ? t('direct.yourBrowser') : t('viewer.agentBrowser', { agent: owner })}
            picture={screenshotUrl}
            send={submit}
            viewport={viewport}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-center text-sm text-[color:var(--tx2)]">{emptyState}</div>
        )}
        {screenshotUrl ? (
          <BrowserPreviewStatus
            countdown={countdown?.warning ? { expired: countdown.expired, secondsLeft: countdown.secondsLeft } : null}
            disclosure=""
            onContinue={() => keepAlive.mutate()}
            pending={keepAlive.isPending}
            status={previewStatus}
            variant={variant}
          />
        ) : null}
      </div>
      {variant === 'fullscreen' ? (
        <p className="flex-shrink-0 px-4 py-2 text-xs text-[color:var(--tx3)]">
          {resizeShared
            ? t('viewer.resizeShared')
            : claimFailed
            ? t('viewer.claimFailed')
            : inputStopped && viewerHasLiveLease
              ? t('viewer.inputConnectionStopped')
              : inputStopped
                ? t('viewer.inputExpired')
              : session.data?.canControl === false
                ? t('viewer.watchOnly')
              : canDrive
              ? t('viewer.notRecorded')
              : t('viewer.liveTakeControl')}
        </p>
      ) : null}
      <TeamShareConfirmDialog
        blocking={variant === 'fullscreen'}
        onCancel={() => setAskTeamShare(false)}
        onConfirm={() => {
          setAskTeamShare(false)
          control.take({ sharedWithTeamConfirmed: true })
        }}
        open={askTeamShare}
        pending={control.pending}
      />
    </div>
  )
}
