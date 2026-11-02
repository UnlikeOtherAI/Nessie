import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import { SettingsSidebarNav } from '../../src/layouts/admin-shell/SettingsSidebarNav'
import { SettingsProfilePage } from '../../src/pages/settings/SettingsProfilePage'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ProductUsageProvider, useProductUsage } from '../../src/providers/ProductUsageProvider'
import { useSendMessage } from '../../src/facades/messages/hooks'
import { useCreateTask } from '../../src/facades/tasks/hooks'
import { useCreateKnowledgePage } from '../../src/facades/knowledge/hooks'
import '../../src/styles.css'

const id = '10000000-0000-4000-8000-000000000001'
const params = new URLSearchParams(location.search)
const me = {
  user: { id, displayName: 'Alex Example', email: 'alex@example.test', preferences: {}, roleIds: [], superAdmin: false },
  context: { organizationId: id, teamId: id },
  auth: { providerType: 'uoa', providerId: 'uoa' },
  session: { sessionId: id },
}
const session = { token: 'synthetic-product-usage-fixture', me, sessionState: 'authenticated',
  applyMeResponse: async () => undefined, logout: async () => 'signed-out' } as never
const client = createApiClient({ baseUrl: '', token: 'synthetic-product-usage-fixture' })
const queries = new QueryClient({ defaultOptions: {
  queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity },
} })
const Probe = () => {
  const usage = useProductUsage()
  const send = useSendMessage(id)
  const task = useCreateTask()
  const document = useCreateKnowledgePage(id)
  useEffect(() => {
    Object.assign(window, { usageFixture: {
      ready: Boolean(usage),
      flush: () => usage?.flush(),
      send: () => send.mutateAsync({ content: 'PRIVATE MESSAGE MUST NEVER LEAVE FOR ANALYTICS' }),
      task: () => task.mutateAsync({ title: 'PRIVATE TASK', projectId: id }),
      document: () => document.mutateAsync({ title: 'PRIVATE DOCUMENT', bodyMarkdown: 'PRIVATE BODY' } as never),
      me,
    } })
  }, [usage, send, task, document])
  return null
}
const SettingsHome = () => {
  const { pathname } = useLocation()
  return <SettingsSidebarNav pathname={pathname} />
}
activateTeamContent({ apiOrigin: location.origin, userId: id, organizationId: id, teamId: id })
document.documentElement.dataset.theme = params.get('theme') === 'midnight' ? 'midnight' : 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <MemoryRouter initialEntries={['/settings']}><LocalBackProvider><ToastProvider><FocusModeProvider>
      <ProductUsageProvider><Probe />
        <main className="h-dvh bg-[color:var(--main)] text-[color:var(--tx)]">
          <Routes><Route path="/settings" element={<SettingsHome />} />
            <Route path="/settings/profile" element={<SettingsProfilePage />} /></Routes>
        </main>
      </ProductUsageProvider>
    </FocusModeProvider></ToastProvider></LocalBackProvider></MemoryRouter>
  </ApiClientProvider></AuthSessionContext.Provider></QueryClientProvider>,
)
