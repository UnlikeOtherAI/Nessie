import React from 'react'
import ReactDOM from 'react-dom/client'
import { AppProvider } from './providers/AppProvider'
import { TeamOpeningCard } from './components/primitives/TeamOpeningCard'
import { initializeLocalization } from './i18n/i18n'
import { installBuildFreshnessCheck } from './lib/build-freshness'
import { installNativeAdminCache } from './lib/native-admin-cache'
import { disableWebviewZoom } from './lib/disable-zoom'
import { installReloadShortcut } from './lib/reload-shortcut'
import { installErrorReporting } from './lib/error-reporting'
import '@fontsource-variable/source-serif-4/wght.css'
import './styles.css'
import './providers/notifications.css'
import '@nessie/sign-in-surface/styles.css'
import '@nessie/sign-in-surface/story.css'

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

await initializeLocalization()

ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: (error) => reportError(error, 'react'),
  onCaughtError: (error) => reportError(error, 'react'),
  onRecoverableError: (error) => reportError(error, 'react'),
}).render(
  <React.StrictMode>
    <AppProvider renderTeamOpening={(message) => <TeamOpeningCard message={message} />} />
  </React.StrictMode>,
)
