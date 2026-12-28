import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { buildPage, decodeKeysetCursor } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AlertsPage } from '../../src/pages/AlertsPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/providers/notifications.css'
import '../../src/styles.css'

// Every other alert is already read. A cursor from the wrong list would skip
// the newest unread rows even though the summary still counts them.
const uuid = (n: number) => `63000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alerts = Array.from({ length: 64 }, (_, index) => {
  // A reload must resolve the same boundary in the same synthetic inbox.
  const createdAt = new Date(Date.UTC(2026, 11, 27, 8, 0) - index * 60_000).toISOString()
  return {
    actorDisplayName: `Caller ${index + 1}`, channelId: uuid(1), channelLabel: 'design',
    createdAt, id: uuid(100 + index), kind: 'call_missed', messageId: uuid(200 + index),
    readAt: index % 2 ? createdAt : null,
  }
})
const unread = () => alerts.filter((alert) => !alert.readAt)
const reads: string[] = []
const writes: string[] = []
const scenario = new URLSearchParams(location.search)
const refuseFirstMark = scenario.get('mark') === 'retry'
let readNewerOnPrevious = scenario.get('readElsewhere') === 'newer'
Object.assign(window, { __alertPageReads: reads, __alertWrites: writes })
const client = {
  get: async (path: string) => {
    if (path.endsWith('/alerts/summary') && scenario.get('summary') === 'offline') {
      throw new Error('Synthetic summary failure')
    }
    return { unreadCount: unread().length }
  },
  getPage: async (path: string) => {
    reads.push(path)
    const params = new URL(path, location.origin).searchParams
    const backwards = params.get('direction') === 'backward'
    const cursor = decodeKeysetCursor(params.get('cursor') ?? undefined)
    if (backwards && cursor && readNewerOnPrevious) {
      readNewerOnPrevious = false
      for (const alert of unread()) {
        if (new Date(alert.createdAt) > cursor.createdAt) alert.readAt = alert.createdAt
      }
    }
    const rows = params.get('unread') === 'true' ? unread() : alerts
    const candidates = rows.map(row => ({ ...row, createdAt: new Date(row.createdAt) }))
      .filter(row => !cursor || (backwards ? row.createdAt > cursor.createdAt : row.createdAt < cursor.createdAt))
    const page = buildPage({
      direction: backwards ? 'backward' : 'forward',
      hasCursor: Boolean(cursor),
      limit: Number(params.get('limit') ?? 25),
      rows: backwards ? candidates.reverse() : candidates,
      total: rows.length,
    })
    return { data: page.data.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), meta: page.meta }
  },
  post: async (_path: string, input: { all?: boolean; ids?: string[] }) => {
    writes.push(_path)
    if (refuseFirstMark && writes.length === 1) throw new Error('Synthetic mark-read failure')
    const affected = unread().filter((row) => input.all || input.ids?.includes(row.id))
    for (const row of affected) row.readAt = new Date().toISOString()
    return { read: affected.length, unreadCount: unread().length }
  },
} as unknown as ApiClient

// The real shell mounts the page inside an admitted team. Restoring a new
// session after mount would retire the page's pending redirects and write
// the fixture account into the local app's storage.
const context = { organizationId: uuid(2), teamId: uuid(3) }
const user = { id: uuid(4), displayName: 'Alerts reader', roleIds: ['member'] }
activateTeamContent({ apiOrigin: location.origin, userId: user.id, ...context })
const session = {
  token: null, me: { context, user, auth: { providerType: 'local-bootstrap' } },
} as unknown as AuthSessionContextValue
const router = createMemoryRouter([
  { path: '/alerts', element: <LocalBackProvider><PhoneNavigationProvider>
    <ToastProvider><main className="h-dvh"><AlertsPage /></main></ToastProvider>
  </PhoneNavigationProvider></LocalBackProvider> },
  { path: '*', element: <p>Opened a synthetic channel message.</p> },
], { initialEntries: [`/alerts${location.search}`] })
router.subscribe(({ location: at }) => window.history.replaceState(null, '', location.pathname + at.search))
document.documentElement.dataset.theme = 'nebula'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
