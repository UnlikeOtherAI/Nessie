import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ToolFeedbackPage } from '../../src/pages/admin/ToolFeedbackPage'
import { AdminSectionLinks } from '../../src/layouts/admin-shell/AdminSectionLinks'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import { SUPER_USERS_PATH } from '../../src/layouts/admin-shell/admin-nav-items'
import { TOOL_FEEDBACK_PATH } from '../../src/components/features/tool-feedback/useFeedbackReports'
import { installAgentFixtureFetch } from '../support/agent-fixture-fetch'
import { id, reportList, reportsFor } from './reports'
import type { ReactNode } from 'react'
import '../../src/styles.css'
const params = new URLSearchParams(location.search)
const state = params.get('state') ?? (location.pathname.endsWith('/routed.html') ? 'entry' : 'returning')
const superAdmin = state !== 'denied' && params.get('superAdmin') !== '0'
const role = params.get('role') ?? 'owner'
const rows = reportsFor(params.get('empty') === '1' ? 'empty' : state)
const calls: string[] = []
let refuseOnce = params.get('error')
window.localStorage.setItem('nessie.admin.token', 'tool-feedback-e2e')
window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({mode:'imported',token:'tool-feedback-e2e'}))
installAgentFixtureFetch(async (url) => {
  if (url.pathname === '/api/auth/me') {
    return Response.json({ data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
      context: {
        bootstrapMode: false,
        organizationId: id(2),
        projectId: null,
        teamId: id(3),
      },
      session: { issuedAt: '2026-10-05T00:00:00.000Z', sessionId: 'tool-feedback-e2e' },
      user: {
        displayName: 'Fixture member',
        email: 'fixture@example.test',
        id: id(5),
        roleIds: [role],
        superAdmin,
      },
    } })
  }
  if (url.pathname === '/api/v1/identity/organizations/current') {
    return Response.json({ data: { id: id(2), name: 'Fixture', administration: { status: 'allowed' } } })
  }
  const base = '/api/v1/billing-platform/ops/tool-feedback'
  if (url.pathname === base || url.pathname.startsWith(`${base}/`)) {
    calls.push(url.pathname + url.search)
    if (!superAdmin) return Response.json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }, { status: 403 })
    const failThisRead = refuseOnce === (url.pathname === base ? 'list-once' : 'detail-once')
    if (failThisRead) refuseOnce = null
    if (failThisRead || params.get('error') === '1' || state === 'error') {
      return Response.json({ error: { code: 'FAILED', message: 'Unavailable' } }, { status: 500 })
    }
    if (state === 'loading') return new Promise<Response>(() => {})
    if (url.pathname === base) {
      return Response.json({ data: reportList(rows, url.searchParams, state !== 'unavailable') })
    }
    const report = rows.find((row) => row.id === url.pathname.slice(base.length + 1))
    return report ? Response.json({ data: report })
      : Response.json({ error: { code: 'NOT_FOUND', message: 'Missing report' } }, { status: 404 })
  }
  return Response.json({ data: [] })
})

const Ready = ({ children }: { children: ReactNode }) => useTeamContentContext().key ? <>{children}</> : null
const framed = (body: ReactNode) => <LocalBackProvider>
  <main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">{body}</main>
</LocalBackProvider>
const start = () => {
  if (state === 'entry') return SUPER_USERS_PATH
  if (state === 'detail') return `${TOOL_FEEDBACK_PATH}/${id(1)}`
  if (state === 'group') return `${TOOL_FEEDBACK_PATH}?similarTo=${id(1)}&sort=similarity`
  if (state === 'unavailable') return `${TOOL_FEEDBACK_PATH}?query=connection&sort=similarity`
  if (state === 'paged') return `${TOOL_FEEDBACK_PATH}?limit=10`
  return TOOL_FEEDBACK_PATH
}
const router = createMemoryRouter([
  { path: SUPER_USERS_PATH, element: framed(<AdminSectionLinks />) },
  { path: TOOL_FEEDBACK_PATH, element: framed(<ToolFeedbackPage />) },
  { path: `${TOOL_FEEDBACK_PATH}/:reportId`, element: framed(<ToolFeedbackPage />) },
  { path: '/admin', element: <p>Admin</p> },
], { initialEntries: [params.get('at') ?? start()] })
Object.assign(window, { __feedbackRouter: router, __feedbackCalls: calls })
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw Error('Missing root')
createRoot(root).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <AuthSessionProvider><ApiClientProvider client={createApiClient({ baseUrl: '', token: 'tool-feedback-e2e' })}>
    <Ready><RouterProvider router={router} /></Ready>
  </ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
