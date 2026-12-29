import { useUsers } from '../../src/facades/users/hooks'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema, type ChannelWebhookRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createMemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { ConversationDetails } from '../../src/components/features/channels/details/ConversationDetails'
import { detailsPath } from '../../src/components/features/channels/details/details-sections'
import { initializeLocalization } from '../../src/i18n/i18n'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import type { ChannelRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

/**
 * A room's Details › Webhooks, driven through the real panel
 * (docs/standards/channel-webhooks.md). Only the API is substituted: the
 * webhook list lives in `webhooks`, every write is listed in `writes`, and a
 * made or replaced webhook answers a synthetic address once, as the server does.
 * `?manage=0` draws the room for somebody who may not change it.
 */

const uuid = (digit: number) => `${digit.toString().repeat(8)}-1111-4111-8111-111111111111`
const CHANNEL_ID = uuid(1)
const params = new URLSearchParams(window.location.search)
const channel = ChannelRecordSchema.parse({
  id: CHANNEL_ID, label: 'ops-alerts', topic: 'Production alerts', description: null,
  type: 'standard', visibility: 'public', organizationId: uuid(2), projectId: uuid(3),
  projectName: 'Platform', teamId: uuid(4), teamName: 'Engineering', defaultThreadId: uuid(5),
  viewerCanManage: params.get('manage') !== '0', viewerCanManageAgents: true, viewerIsMember: true, muted: false,
  viewerCanConfigureAnnouncements: true, viewerCanPost: true, adminOnlyPosting: false, mandatoryAnnouncements: false,
  decisionPolicy: null, createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
})
let webhooks: ChannelWebhookRecord[] = params.get('state') === 'returning'
  ? [{ id: uuid(8), channelId: CHANNEL_ID, name: 'Grafana', tokenHint: 'q7Zx', createdAt: '2026-11-10T09:00:00.000Z',
    lastUsedAt: new Date(Date.now() - 12 * 60_000).toISOString(), createdBy: { id: uuid(6), name: 'Ada Lovelace' } }]
  : []
const writes: Array<{ method: string; path: string; body?: unknown }> = []
let minted = 0
const address = () => {
  minted += 1
  return `https://api.nessie.works/api/channel-webhooks/nwh_${'Fixture0Address'.repeat(3).slice(0, 39)}${minted}abc`
}

const client = {
  get: async (path: string) => (path.endsWith('/webhooks') ? webhooks : []),
  post: async (path: string, body: { name?: string }) => {
    writes.push({ method: 'POST', path, body })
    const url = address()
    if (path.endsWith('/new-url')) {
      const id = path.split('/').at(-2)!
      webhooks = webhooks.map((hook) => (hook.id === id ? { ...hook, tokenHint: url.slice(-4) } : hook))
      return { url, webhook: webhooks.find((hook) => hook.id === id) }
    }
    const webhook: ChannelWebhookRecord = { id: `00000000-0000-4000-8000-${String(minted).padStart(12, '0')}`,
      channelId: CHANNEL_ID, name: body.name ?? '', tokenHint: url.slice(-4), createdAt: new Date().toISOString(),
      lastUsedAt: null, createdBy: { id: uuid(6), name: 'Ada Lovelace' } }
    webhooks = [...webhooks, webhook]
    return { url, webhook }
  },
  patch: async (path: string, body: { name: string }) => {
    writes.push({ method: 'PATCH', path, body })
    const id = path.split('/').at(-1)!
    webhooks = webhooks.map((hook) => (hook.id === id ? { ...hook, name: body.name } : hook))
    return webhooks.find((hook) => hook.id === id)
  },
  delete: async (path: string) => {
    writes.push({ method: 'DELETE', path })
    const id = path.split('/').at(-1)!
    webhooks = webhooks.filter((hook) => hook.id !== id)
    return undefined
  },
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Conversation = () => {
  const usersQuery = useUsers()
  const navigate = useNavigate()
  const location = useLocation()
  const [room] = useState<ChannelRecord>(channel)
  useEffect(() => {
    Object.assign(window, { __channelWebhooksFixture: { webhooks: () => webhooks, writes } })
  }, [])
  return (
    <main className="min-h-screen bg-[var(--bg)] p-4 text-[color:var(--tx)]">
      <h1 className="mb-4 text-lg font-semibold">#{room.label}</h1>
      <button
        className="admin-button admin-button-secondary"
        onClick={() => void navigate(detailsPath(room.id, 'general', location.search))}
        type="button"
      >
        Details
      </button>
      <ConversationDetails
        agentTools={[]}
        agents={[]}
        usersQuery={usersQuery}
        boundAgents={[]}
        channel={room}
        channelUsers={[]}
        currentUserId={uuid(6)}
        onClose={() => void navigate(`/channels/${room.id}`)}
        onOpenTool={() => {}}
        personalAssistantPresences={[]}
        threadId={null}
      />
    </main>
  )
}

const router = createMemoryRouter(
  [{
    element: <LocalBackProvider><PhoneNavigationProvider><Conversation /></PhoneNavigationProvider></LocalBackProvider>,
    path: '/channels/:channelId/*',
  }],
  { initialEntries: [`/channels/${CHANNEL_ID}/info?section=webhooks`] },
)

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <RouterProvider router={router} />
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
