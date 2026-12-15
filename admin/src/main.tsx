import './lib/install-error-reporting'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { AppProvider } from './providers/AppProvider'
import { initializeLocalization } from './i18n/i18n'
import {
  handleStaleBuildFailure, installBuildFreshnessCheck, isStaleBuildError, isStaleBuildReloadPending,
} from './lib/build-freshness'
import { disableWebviewZoom } from './lib/disable-zoom'
import { installReloadShortcut } from './lib/reload-shortcut'
import { serviceWorkerUrl } from './lib/web-push'
import { reportAdminFault } from './lib/error-reporting'
import '@fontsource-variable/source-serif-4/wght.css'
import './styles.css'
import './providers/notifications.css'
import '@nessie/sign-in-surface/styles.css'

// Webview-shell behaviours (no-ops in regular browsers): Cmd/Ctrl+R refresh and
// locking out pinch/keyboard zoom.
installReloadShortcut()
disableWebviewZoom()
installBuildFreshnessCheck()
// Register the service worker (web push + notification clicks). Guarded for
// browsers / webviews without service-worker support; failures are non-fatal.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const worker = navigator.serviceWorker.controller
    if (!worker || event.source !== worker) return
    const data = event.data as { type?: unknown; faultCode?: unknown; name?: unknown } | null
    if (data?.type !== 'nessie:sw-fault') return
    const { faultCode, name } = data
    if (faultCode === 'sw_error' || faultCode === 'sw_rejection'
      || faultCode === 'sw_install' || faultCode === 'sw_activate'
      || faultCode === 'sw_push' || faultCode === 'sw_notification_click') {
      reportAdminFault({ name }, 'service-worker', { faultCode })
    }
  })
  const registerWorker = () => {
    void navigator.serviceWorker.register(serviceWorkerUrl()).catch((error: unknown) => {
      if (error instanceof DOMException && (error.name === 'SecurityError' || error.name === 'NotAllowedError')) return
      reportAdminFault(error, 'service-worker', { faultCode: 'sw_registration' })
    })
  }
  if (document.readyState === 'complete') registerWorker()
  else window.addEventListener('load', registerWorker, { once: true })
}

// The navigation stack owns scroll: retained layers keep their position and
// a fresh push starts at 0 (docs/navigation/overview.md §12). The browser's own
// restoration would fight that on every history step.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'

await initializeLocalization()

const reportReactFault = (error: unknown, kind: 'react' | 'react-caught' | 'react-recoverable') => {
  if (isStaleBuildReloadPending()) return
  if (isStaleBuildError(error)) handleStaleBuildFailure(error)
  else reportAdminFault(error, kind)
}

ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: (error) => reportReactFault(error, 'react'),
  onCaughtError: (error) => reportReactFault(error, 'react-caught'),
  onRecoverableError: (error) => reportReactFault(error, 'react-recoverable'),
}).render(
  <React.StrictMode>
    <AppProvider />
  </React.StrictMode>,
)
