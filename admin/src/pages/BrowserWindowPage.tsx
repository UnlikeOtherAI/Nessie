import { Skeleton } from '../components/primitives/Skeleton'
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useParams } from 'react-router-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { FloatingBrowser } from '../components/features/browser-cloud/pip/FloatingBrowser'
import { useBrowserNames } from '../components/features/browser-cloud/pip/useBrowserNames'
import { useCloudBrowserSession } from '../facades/browser-cloud/hooks'
import { desktopPlatform, isDesktopApp } from '../lib/desktop'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'

/** Keeps the window's name — taskbar, Dock menu, switcher — the browser's. */
const BrowserWindowTitle = ({ sessionId }: { sessionId: string }) => {
  const { t } = useTranslation('browserCloud')
  const session = useCloudBrowserSession(sessionId)
  const { title } = useBrowserNames(session.data?.agentId === null
    ? null
    : session.data?.agentName ?? t('common.agent'))
  useEffect(() => {
    document.title = `${title} — Nessie`
  }, [title])
  return null
}

/**
 * One live browser, in a window of its own.
 *
 * Nessie Desktop makes this window (`desktop_open_browser_window`) above the
 * others and points it at this route on the origin the main window is signed
 * in to, which is why it arrives authenticated. It holds the browser and
 * nothing else — no sidebar, tab bar or Help — because a window a person
 * keeps beside their work has nowhere else to go. The same address opens in
 * a browser tab, which is where it is checked.
 */
export const BrowserWindowPage = () => {
  const context = useTeamContentContext()
  const { t } = useTranslation('browserCloud')
  const { sessionId } = useParams<{ sessionId: string }>()
  const { me, sessionState } = useAuthSession()
  // The browser has closed and said so: the window goes with it.
  const close = useCallback(() => {
    if (isDesktopApp()) void getCurrentWindow().close().catch(() => undefined)
    else window.close()
  }, [])

  if (sessionState === 'bootstrap') return <Navigate replace to="/bootstrap" />
  if (sessionState === 'loading' || (sessionState === 'authenticated' && !context.key)) {
    return (
      <main className="h-screen bg-[color:var(--main)] p-6">
        <Skeleton label={t('viewer.empty.connecting')} variant="detail" />
      </main>
    )
  }
  if (sessionState !== 'authenticated' || !me) return <Navigate replace to="/login" />
  if (!sessionId) return <Navigate replace to="/" />

  return (
    <TeamQueryProvider key={context.generation}>
      <BrowserWindowTitle sessionId={sessionId} />
      <div className="h-screen">
        <FloatingBrowser
          frame={isDesktopApp() ? { kind: 'desktop', platform: desktopPlatform() } : { kind: 'pip' }}
          onEnded={close}
          sessionId={sessionId}
        />
      </div>
    </TeamQueryProvider>
  )
}
