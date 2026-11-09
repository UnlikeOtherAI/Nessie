import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Link, RouterProvider } from 'react-router-dom'
import * as Sentry from '@sentry/browser'
import { browserErrorOptions, reportError } from '../../src/lib/error-reporting'
import { initializeLocalization } from '../../src/i18n/i18n'
import { NotFoundPage } from '../../src/pages/NotFoundPage'
import '../../src/styles.css'

const dsn = location.origin.replace('://', '://public@') + '/1'
// Playwright interception retains Chromium keepalive bytes across synthetic replies.
Sentry.init({ ...browserErrorOptions(dsn, 'diagnostics-fixture'),
  transportOptions: { fetchOptions: { keepalive: false } },
})
await initializeLocalization()
let pendingReports: Promise<void> = Promise.resolve()
Object.assign(window, { flushDiagnostics: async () => { await pendingReports; return Sentry.flush(5000) } })

const Home = () => <main>
  <h1>Diagnostics fixture</h1>
  <button onClick={() => { setTimeout(() => { throw new Error('Unhandled diagnostic test error') }, 0) }}>
    Throw an error
  </button>
  <button onClick={() => { void Promise.reject(new Error('Rejected diagnostic test promise')) }}>
    Reject a promise
  </button>
  <button onClick={() => { console.error(new Error('Logged diagnostic test error')) }}>
    Log an error
  </button>
  <button onClick={() => { void fetch('/api/diagnostics/missing') }}>Load missing resource</button>
  <button onClick={() => { void fetch('/api/diagnostics/failed') }}>Load failed resource</button>
  <button onClick={() => {
    pendingReports = (async () => {
      for (let index = 0; index < 12; index += 1) {
        reportError(new Error('Handled diagnostic failure ' + index), 'query')
        await Sentry.flush(5000)
      }
    })()
  }}>Report handled failures</button>
  <Link to="/e2e/error-reporting/missing">Open missing page</Link>
</main>

createRoot(document.getElementById('root')!).render(<RouterProvider router={createBrowserRouter([
  { path: '/e2e/error-reporting/index.html', element: <Home /> },
  { path: '/channels', element: <Home /> },
  { path: '*', element: <NotFoundPage /> },
])} />)
