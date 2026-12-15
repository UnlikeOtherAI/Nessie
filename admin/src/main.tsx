import React from 'react'
import ReactDOM from 'react-dom/client'
import { AppProvider } from './providers/AppProvider'
import { initializeLocalization } from './i18n/i18n'
import {
  handleStaleBuildFailure, installBuildFreshnessCheck, isStaleBuildError, isStaleBuildReloadPending,
} from './lib/build-freshness'
import { installNativeAdminCache } from './lib/native-admin-cache'
import { disableWebviewZoom } from './lib/disable-zoom'
import { installReloadShortcut } from './lib/reload-shortcut'
import { installErrorReporting } from './lib/error-reporting-client'
import { landsInChannels } from './navigation/landing'
import { preloadChannelsPage } from './router-lazy-pages'
import '@fontsource-variable/source-serif-4/wght.css'
import './styles.css'
import './providers/notifications.css'
import '@nessie/sign-in-surface/styles.css'

// Webview-shell behaviours (no-ops in regular browsers): Cmd/Ctrl+R refresh and
// locking out pinch/keyboard zoom.
installReloadShortcut()
disableWebviewZoom()
installNativeAdminCache()
installBuildFreshnessCheck()
const reportError = installErrorReporting(import.meta.env.VITE_SENTRY_DSN)
// Register the service worker (web push + notification clicks). Guarded for
// browsers / webviews without service-worker support; failures are non-fatal.

// The navigation stack owns scroll: retained layers keep their position and
// a fresh push starts at 0 (docs/navigation/overview.md §12). The browser's own
// restoration would fight that on every history step.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'

// The normal signed-in push flow registers the worker. Accept diagnostics only
// from the worker that actually controls this page, using fixed codes.
navigator.serviceWorker?.addEventListener('message', (event) => {
  const worker = navigator.serviceWorker.controller
  if (!worker || event.source !== worker) return
  const data = event.data as { type?: unknown; faultCode?: unknown; name?: unknown } | null
  if (data?.type !== 'nessie:sw-fault') return
  const { faultCode, name } = data
  if (faultCode === 'sw_error' || faultCode === 'sw_rejection'
    || faultCode === 'sw_install' || faultCode === 'sw_activate'
    || faultCode === 'sw_push' || faultCode === 'sw_notification_click') {
    reportError({ name }, 'service-worker', { faultCode })
  }
})

const reportReactFault = (error: unknown, kind: 'react' | 'react-caught' | 'react-recoverable') => {
  if (isStaleBuildReloadPending()) return
  if (isStaleBuildError(error)) handleStaleBuildFailure(error)
  else reportError(error, kind)
}

// The conversation screen is a download of its own
// (docs/standards/admin/first-load.md). A document that will land on one asks
// for it here so it arrives beside the language and the session.
if (landsInChannels()) preloadChannelsPage()

// The first render needs its language. Let the entry module finish evaluating
// while the catalog loads so lazy screens can share the shell's modules.
async function renderApp() {
  await initializeLocalization()

  ReactDOM.createRoot(document.getElementById('root')!, {
    onUncaughtError: (error) => reportReactFault(error, 'react'),
    onCaughtError: (error) => reportReactFault(error, 'react-caught'),
    onRecoverableError: (error) => reportReactFault(error, 'react-recoverable'),
  }).render(
    <React.StrictMode>
      <AppProvider />
    </React.StrictMode>,
  )
}

void renderApp().catch((error: unknown) => reportReactFault(error, 'react'))
