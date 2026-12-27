import { initializeLocalization } from '../../src/i18n/i18n'
import { createRoot } from 'react-dom/client'
import type { ApiClient } from '@nessie/client-core'
import { DevEnvironmentsSection } from '../../src/components/features/dev/machines/DevEnvironmentsSection'
import { DEV_T3_CATALOG_ID } from '@nessie/schemas'
import { NESSIE_APPS, nessieAppsPage } from './nessie-apps-fixture'
import { FixtureSession } from './FixtureSession'
import { LocalT3Sessions } from '../../src/components/features/executors/LocalT3Sessions'
import { AppsPage } from '../../src/pages/AppsPage'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const connectionId = '99999999-9999-4999-8999-999999999999'
const machines = ['Studio', 'Laptop'].slice(0, Number(params.get('machines') ?? 1)).map((label, i) => ({
  id: '22222222-2222-4222-8222-22222222222' + i, label,
  t3ConnectHost: label.toLowerCase() + '.t3coderelay.com',
}))
let enabled = false
let connected = false
let attempts = 0
const serverFields = {
  fieldsBeforeConnect: true,
  connectionFields: [{ key: 'instanceHost', kind: 'host' as const, pattern: '^.+$', example: 'dev.example.com', required: true }],
}
const apiClient = {
  put: async (path: string, body: { enabled: boolean }) => {
    if (path !== `/api/v1/executors/${connectionId}/t3-sessions`) throw new Error('Wrong computer')
    if (params.has('retry') && attempts++ === 0) throw new Error('Unavailable')
    enabled = body.enabled
  },
  post: async (path: string, body: { scopeType: string; connectionFields?: { instanceHost?: string } }) => {
    if (path !== '/api/v1/integrations/apps/t3-code/connect' || !body.connectionFields?.instanceHost || body.scopeType !== 'user') {
      throw new Error('Expected a personal T3 Code connection with a hostname')
    }
    if (params.has('retry') && attempts++ === 0) throw new Error('Unavailable')
    connected = true
    return { status: 'connected', connectionId, toolCount: 1 }
  },
  get: async (path: string) => {
    if (path.startsWith('/api/v1/executors/dev/machines/t3-sessions')) return [{
      executorId: connectionId, label: 'Studio', enabled, available: true,
      snapshot: enabled && !params.has('waiting') ? { environmentId: connectionId, more: false,
        rows: Array.from({ length: 12 }, (_, index) => ({ id: 'thread-' + index, title: 'Review search ' + (index + 1),
          updatedAt: '2026-12-13T11:10:00.000Z', running: index === 0 })) } : null,
    }]
    if (path === '/api/v1/executors/dev/machines/t3-connect') return machines
    if (path === '/api/v1/executors/dev/environments') return {
      environments: [], unregistered: connected ? [{ instanceId: connectionId, label: 'Studio' }] : [],
    }
    if (path === '/api/v1/integrations/apps/t3-code' || path === '/api/v1/integrations/apps/' + DEV_T3_CATALOG_ID) return {
      ...NESSIE_APPS.find(app => app.id === DEV_T3_CATALOG_ID), ...serverFields, availableForNewConnections: true,
      connections: connected ? [{ id: connectionId, status: 'connected' }] : [],
    }
    if (path.startsWith('/api/v1/integrations/apps')) {
      const page = nessieAppsPage(path + (path.includes('?') ? '&' : '?') + 'vouched=true')
      if (page) return { ...page,
        apps: page.apps.map(app => app.id === DEV_T3_CATALOG_ID ? { ...app, ...serverFields } : app) }
    }
    if (path === '/api/comms/providers') return { providers: [], slackPosting: false }
    return []
  },
} as unknown as ApiClient

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('App connection fixture root is missing.')

await initializeLocalization()
createRoot(root).render(
  <FixtureSession client={apiClient}>
    <main className="h-screen bg-[color:var(--bg)] text-[color:var(--tx)]">
      {params.has('sessions') ? <div className="p-5"><LocalT3Sessions executorId={connectionId} /></div>
        : params.has('dev') ? <div className="p-5"><DevEnvironmentsSection machines={[]} /></div> : <AppsPage />}
    </main>
  </FixtureSession>,
)
