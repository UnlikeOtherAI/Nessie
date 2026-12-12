import './browser-pip.css'
import { useEffect, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

import {
  useBrowserControl,
  useCloudBrowserSession,
  useKeepBrowserAlive,
} from '../../../../facades/browser-cloud/hooks'
import type { DesktopPlatform } from '../../../../lib/desktop'
import { BrowserCanvasSurface } from '../BrowserCanvasSurface'
import { BrowserControlBar } from '../BrowserControlBar'
import { browserControlState } from '../browser-control-state'
import { browserCountdown, formatCountdown } from '../session-countdown'
import { useBrowserCanvas } from '../useBrowserCanvas'
import { FloatingBrowserTabs } from './FloatingBrowserTabs'
import { FloatingBrowserToolbar } from './FloatingBrowserToolbar'
import { useBrowserNames } from './useBrowserNames'
import { useFrameTint } from './useFrameTint'

/** How long a closed browser's window stays to say so before it goes. */
const CLOSED_LINGER_MS = 2_500

type FloatingBrowserProps = {
  /**
   * Who draws the window's frame. `pip`: the operating system, around a
   * browser picture-in-picture window. `desktop`: Nessie Desktop's own
   * window, whose top row is ours — it drags the window and leaves room for
   * the window's own lights.
   */
  frame: { kind: 'pip' } | { kind: 'desktop'; platform: DesktopPlatform | null }
  /** The browser closed and has said so; the host closes the window. */
  onEnded: () => void
  sessionId: string
  /** The document this renders into, for its visibility. */
  visibilityDocument?: Document
}

/**
 * A live browser in a window of its own, which a person can move anywhere
 * on their screen and keep in view while they work elsewhere.
 *
 * The window decides how much browser it is from the room it is given, never
 * from a setting. Small, it is the page and nothing else; a pointer over it
 * brings up who has control and Take control. Wider, Back, Forward, Reload and
 * the address arrive. Larger still, the agent's tabs line up along the top,
 * the way Kelpie draws them, and the chrome takes the colour of the page. Each
 * step fades and unfolds as the window crosses it, in both directions
 * (container queries in `styles.css`, `.floating-browser`).
 *
 * It is the same browser as the Browser column, on the same claim: Take
 * control here is Take control there, and the agent's own actions are refused
 * until the person hands back.
 */
export const FloatingBrowser = ({ frame, onEnded, sessionId, visibilityDocument }: FloatingBrowserProps) => {
  const { t } = useTranslation('browserCloud')
  const session = useCloudBrowserSession(sessionId)
  const { refetch } = session
  const control = useBrowserControl(sessionId)
  const state = browserControlState(session.data, control)
  const canvas = useBrowserCanvas(sessionId, {
    live: state.live,
    onClosed: () => void refetch(),
    ...(visibilityDocument ? { visibilityDocument } : {}),
  })
  const tint = useFrameTint(canvas.picture)
  const keepAlive = useKeepBrowserAlive(sessionId)
  const [askTeamShare, setAskTeamShare] = useState(false)
  const [keepFailed, setKeepFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const direct = session.data?.agentId === null
  const agent = direct ? null : session.data?.agentName ?? t('common.agent')
  const names = useBrowserNames(agent)
  const canDrive = state.controller === 'you' && canvas.connected && !canvas.inputStopped
  const ended = session.data !== undefined && !state.live
  const resumed = session.data?.runId === null
  const countdown = browserCountdown(resumed ? session.data?.expiresAt : null, now)
  const needsTeamShare = direct && session.data?.sessionKind === 'team' && !control.teamShareConfirmed
  // This window says why a press failed itself: the app's toast would appear
  // in the window behind it.
  const teamShareRefused = control.error instanceof ApiClientError
    && control.error.code === 'CLOUD_BROWSER_TEAM_SHARE_UNCONFIRMED'
  const takeFailed = control.error !== null && control.error !== undefined && !teamShareRefused

  useEffect(() => {
    if (!resumed || !session.data?.expiresAt) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [resumed, session.data?.expiresAt])
  useEffect(() => {
    if (!ended) return undefined
    const timer = window.setTimeout(onEnded, CLOSED_LINGER_MS)
    return () => window.clearTimeout(timer)
  }, [ended, onEnded])
  // The server refuses an unconfirmed team sign-in wherever it is attempted;
  // that refusal is answered with the same question.
  useEffect(() => {
    if (teamShareRefused) setAskTeamShare(true)
  }, [teamShareRefused])

  const take = (): void => {
    canvas.resumeInput()
    if (needsTeamShare) setAskTeamShare(true)
    else control.take()
  }
  const controlBar = (className?: string) => (
    <BrowserControlBar
      agentName={agent}
      className={className}
      onHandBack={control.handBack}
      onReconnect={canvas.reconnect}
      onTake={take}
      pending={control.pending}
      state={state}
      stopped={canvas.inputStopped}
    />
  )
  const style = tint ? ({ '--fb-tint': tint.color } as CSSProperties) : undefined
  const stage = !canvas.picture
    ? (session.isLoading ? t('viewer.empty.connecting')
      : ended ? t('viewer.empty.closed')
        : canvas.pictureFailed ? t('viewer.empty.refreshFailed') : t('viewer.empty.preparing'))
    : null

  return (
    <div
      className="floating-browser"
      data-driving={canDrive ? 'true' : 'false'}
      data-ended={ended ? 'true' : 'false'}
      data-frame={frame.kind}
      data-ink={tint ? (tint.lightInk ? 'light' : 'dark') : 'theme'}
      data-platform={frame.kind === 'desktop' ? frame.platform ?? 'web' : undefined}
      style={style}
    >
      <header className="fb-chrome">
        <div className="fb-row fb-row--top">
          <div className="fb-row-inner">
            <div className="fb-top" data-tauri-drag-region={frame.kind === 'desktop' ? true : undefined}>
              <span className="fb-title" data-tauri-drag-region={frame.kind === 'desktop' ? true : undefined}>
                {names.title}
              </span>
              <div className="fb-top-tabs">
                <FloatingBrowserTabs
                  canDrive={canDrive} pageUrl={canvas.pageUrl} send={canvas.send} tabs={canvas.tabs}
                />
              </div>
            </div>
          </div>
        </div>
        <div className="fb-row fb-row--toolbar">
          <div className="fb-row-inner">
            <div className="fb-toolbar-row">
              <FloatingBrowserToolbar canDrive={canDrive} pageUrl={canvas.pageUrl} send={canvas.send} />
              {controlBar('fb-control')}
            </div>
          </div>
        </div>
      </header>
      <main className="fb-stage">
        {canvas.picture ? (
          <BrowserCanvasSurface
            canDrive={canDrive}
            label={agent === null ? t('direct.yourBrowser') : t('viewer.agentBrowser', { agent })}
            picture={canvas.picture}
            send={canvas.send}
            viewport={canvas.viewport ?? session.data?.viewport ?? null}
          />
        ) : (
          <p className="fb-stage-note">{stage}</p>
        )}
        <div className="fb-hover-bar">
          {controlBar()}
        </div>
        {countdown?.warning ? (
          <div className="fb-notice" role="status">
            <span>
              {keepFailed ? t('preview.keepFailed')
                : countdown.expired ? t('preview.closing')
                  : t('preview.closesIn', { time: formatCountdown(countdown.secondsLeft) })}
            </span>
            <button className="admin-button admin-button-primary admin-button-compact" disabled={keepAlive.isPending}
              onClick={() => {
                setKeepFailed(false)
                keepAlive.mutate(undefined, { onError: () => setKeepFailed(true) })
              }} type="button">
              {keepAlive.isPending ? t('preview.keeping') : t('preview.continue')}
            </button>
          </div>
        ) : null}
        {takeFailed && !countdown?.warning ? (
          <div className="fb-notice" role="alert">{t('control.takeFailed')}</div>
        ) : null}
        {askTeamShare ? (
          <div className="fb-notice fb-notice--question" role="alertdialog" aria-label={t('direct.teamShare.title')}>
            <strong>{t('direct.teamShare.title')}</strong>
            <span>{t('direct.teamShare.body')}</span>
            <span className="fb-notice-actions">
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setAskTeamShare(false)} type="button">{t('common.cancel')}</button>
              <button className="admin-button admin-button-primary admin-button-compact" disabled={control.pending}
                onClick={() => {
                  setAskTeamShare(false)
                  control.take({ sharedWithTeamConfirmed: true })
                }} type="button">{t('direct.teamShare.confirm')}</button>
            </span>
          </div>
        ) : null}
      </main>
    </div>
  )
}
