import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { AppDetailRecordSchema, type FinanceBooksConfigure, type FinanceBooksPreparation,
  type FinanceBooksSetup } from '@nessie/schemas'
import { makeMe } from '../live-entitlements/data'

export const BOOKS_CONNECTION = '20000000-0000-4000-8000-000000000001'
export const BOOKS_ID = '30000000-0000-4000-8000-000000000001'
export const BOOKS_GENERATION = '40000000-0000-4000-8000-000000000001'
export const makeBooksUiFixture = (mode = 'ready', organizationRole = 'member') => {
  const me = makeMe(organizationRole)
  me.user.superAdmin = mode !== 'pilotOff'
  let readBarrier: Promise<void> | null = null; let releaseRead = () => {}
  let prepareBarrier: Promise<void> | null = null; let releasePrepare = () => {}
  const state = { mode, calls: [] as Array<{ method: string; path: string; body?: unknown }> }
  const setup: FinanceBooksSetup = { organizationId: me.context.organizationId, teamId: me.context.teamId,
    connection: { id: BOOKS_CONNECTION, label: 'Xero', version: BOOKS_CONNECTION },
    books: { id: BOOKS_ID, name: 'Synthetic studio books' }, binding: null, canAdmin: mode !== 'adminDenied',
    financialReadEnabled: false }
  const app = AppDetailRecordSchema.parse({ id: BOOKS_CONNECTION, slug: 'xero', name: 'xero', displayName: 'Xero', aliases: [],
    state: 'connected', authMethod: 'oauth2', distribution: 'remote', categories: ['finance'],
    primaryCategory: 'finance', appSource: 'nessie_catalog', trustLevel: 'verified', tags: [],
    iconUrl: null, vendor: 'Xero', shortDescription: 'Synthetic Xero connection for books ownership.',
    longDescription: null, documentationUrl: null, websiteUrl: null, repositoryUrl: null,
    connectionCount: 1, toolCount: 0, promptCount: null, resourceCount: null, locked: false,
    featured: false, featuredOrder: null, managedByIntegration: false, availableForNewConnections: true,
    canEditTransport: false, canCurate: false, capabilities: { tools: [] }, agentsWithAccess: [],
    connections: [{ id: BOOKS_CONNECTION, displayName: 'This team', scopeType: 'team', scopeId: me.context.teamId,
      status: 'connected', canDisconnect: false, canReconnect: true, canRefreshCapabilities: false,
      lastConnectedAt: null, errorMessage: null }],
  })
  if (mode === 'configured' || mode === 'retired') setup.binding = {
    generationId: BOOKS_GENERATION, connectionId: BOOKS_CONNECTION, nativeBooksId: BOOKS_ID,
    acceptedAt: '2026-11-08T00:00:00Z', retiredAt: mode === 'retired' ? '2026-11-08T01:00:00Z' : null }
  const fail = () => {
    const failures: Record<string, string> = { viewDenied: 'POLICY_VIEW_DENIED', private: 'CONNECTION_MISSING',
      missing: 'CREDENTIAL_MISSING', providerDenied: 'PROVIDER_DENIED', changed: 'BINDING_CHANGED' }
    const code = failures[state.mode]
    if (code) throw new ApiClientError('Synthetic protected refusal', 'FINANCE_BOOKS_' + code,
      code === 'PROVIDER_DENIED' || code.includes('DENIED') ? 403 : 409)
  }
  const base = '/api/finance/books/connections/' + BOOKS_CONNECTION
  const client = {
    getPage: async (path: string) => {
      state.calls.push({ method: 'GET', path })
      if (!path.startsWith('/api/policy/rules?')) throw Error('Unexpected synthetic paged GET ' + path)
      return { data: [], meta: { limit: 25, total: 0, hasMore: false, nextCursor: null, prevCursor: null } }
    },
    get: async (path: string) => {
      state.calls.push({ method: 'GET', path })
      if (path === '/api/teams') return [{ id: me.context.teamId, name: 'Synthetic team' }]
      if (path === '/api/apps/xero') return app
      if (path === base) { fail(); const value = structuredClone(setup)
        if (readBarrier) await readBarrier
        return value }
      if (path.startsWith('/api/finance/')) throw Error('Unexpected synthetic Finance GET ' + path)
      if (path.includes('/agents')) return []
      return []
    },
    post: async (path: string, body: unknown) => {
      state.calls.push({ method: 'POST', path, body }); fail()
      if (path === base + '/prepare') { const value = { preparationId: BOOKS_ID,
        expiresAt: new Date(Date.now() + (state.mode === 'expired' ? -1000 : 120_000)).toISOString(),
        setup: structuredClone(setup) } satisfies FinanceBooksPreparation
        if (prepareBarrier) await prepareBarrier
        return value }
      if (path === base + '/retire') {
        setup.binding!.retiredAt = new Date().toISOString()
        return { binding: structuredClone(setup.binding), replayed: false, financialReadEnabled: false }
      }
      throw Error('Unexpected synthetic POST ' + path)
    },
    put: async (path: string, body: FinanceBooksConfigure) => {
      state.calls.push({ method: 'PUT', path, body }); fail()
      if (path !== base || body.exclusiveSalesOwnership !== true) throw Error('Unexpected synthetic declaration')
      setup.binding = { generationId: BOOKS_GENERATION, connectionId: BOOKS_CONNECTION, nativeBooksId: BOOKS_ID,
        acceptedAt: new Date().toISOString(), retiredAt: null }
      return { binding: structuredClone(setup.binding), replayed: false, financialReadEnabled: false }
    },
  } as unknown as ApiClient
  return { me, app, setup, client, state,
    holdRead: () => { readBarrier = new Promise(done => { releaseRead = done }) },
    releaseRead: () => { readBarrier = null; releaseRead() },
    holdPrepare: () => { prepareBarrier = new Promise(done => { releasePrepare = done }) },
    releasePrepare: () => { prepareBarrier = null; releasePrepare() } }
}
