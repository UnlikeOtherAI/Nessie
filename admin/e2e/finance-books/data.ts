import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { APPROVAL_ACTIONS, AppDetailRecordSchema, FinanceBooksOwnershipDecisionSchema, type FinanceBooksConfigure,
  type FinanceBooksOwnershipProposal, type FinanceBooksPreparation, type FinanceBooksSetup } from '@nessie/schemas'
import { makeMe } from '../live-entitlements/data'

export const BOOKS_CONNECTION = '20000000-0000-4000-8000-000000000001'
export const BOOKS_CONNECTION_ALT = '20000000-0000-4000-8000-000000000002'
export const BOOKS_ID_ALT = '30000000-0000-4000-8000-000000000002'
export const BOOKS_ID = '30000000-0000-4000-8000-000000000001'
export const BOOKS_GENERATION = '40000000-0000-4000-8000-000000000001'
export const makeBooksUiFixture = (mode = 'ready', organizationRole = 'member', superAdmin = false) => {
  const me = makeMe(organizationRole)
  me.user.superAdmin = superAdmin
  let readBarrier: Promise<void> | null = null; let releaseRead = () => {}
  let prepareBarrier: Promise<void> | null = null; let releasePrepare = () => {}
  let refuseTeam = mode === 'teamRefused' || mode === 'teamMissing'
  const state = { mode, calls: [] as Array<{ method: string; path: string; body?: unknown }> }
  const setup: FinanceBooksSetup = { organizationId: me.context.organizationId, teamId: me.context.teamId,
    connection: { id: BOOKS_CONNECTION, label: 'Xero', version: BOOKS_CONNECTION },
    books: { id: BOOKS_ID, name: 'Synthetic studio books' }, binding: null, canAdmin: mode !== 'adminDenied',
    financialReadEnabled: false }
  const proposal: FinanceBooksOwnershipProposal = {
    id: '50000000-0000-4000-8000-000000000001', key: '50000000-0000-4000-8000-000000000002',
    organizationId: setup.organizationId, teamId: setup.teamId, approverId: '50000000-0000-4000-8000-000000000003',
    operation: APPROVAL_ACTIONS.financeBooksDeclare, intentHash: 'a'.repeat(64),
    expiresAt: new Date(Date.now() + 120_000).toISOString(), status: 'pending', receipt: null,
    review: { organizationId: setup.organizationId, teamId: setup.teamId, connectionId: BOOKS_CONNECTION,
      connectionVersion: BOOKS_CONNECTION, generationId: null, state: 'unconfigured',
      financialReadEnabled: false, source: 'person_reviews_provider' },
  }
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
  if (mode === 'configured' || mode === 'retired' || mode === 'retireRefused') setup.binding = {
    generationId: BOOKS_GENERATION, connectionId: BOOKS_CONNECTION, nativeBooksId: BOOKS_ID,
    acceptedAt: '2026-11-08T00:00:00Z', retiredAt: mode === 'retired' ? '2026-11-08T01:00:00Z' : null }
  if (mode === 'homonyms') {
    app.connections.push({ ...app.connections[0]!, id: BOOKS_CONNECTION_ALT })
    app.connectionCount = app.connections.length
  }
  const setups = new Map(app.connections.map(connection => [connection.id,
    connection.id === BOOKS_CONNECTION ? setup : {
    ...structuredClone(setup), connection: { ...setup.connection, id: connection.id },
    books: { ...setup.books, id: BOOKS_ID_ALT },
  }]))
  const source = (path: string, suffix = '') => app.connections.find(connection =>
    path === '/api/v1/finance/books/connections/' + connection.id + suffix)?.id
  const fail = () => {
    const failures: Record<string, string> = { viewDenied: 'POLICY_VIEW_DENIED', private: 'CONNECTION_MISSING',
      missing: 'CREDENTIAL_MISSING', rejected: 'CREDENTIAL_REJECTED', inactive: 'CONNECTION_INACTIVE',
      noBooks: 'BOOKS_MISSING', unauthorized: 'BOOKS_NOT_AUTHORIZED', providerDenied: 'PROVIDER_DENIED',
      changed: 'BINDING_CHANGED' }
    const code = failures[state.mode]
    if (code) throw new ApiClientError('Synthetic protected refusal', 'FINANCE_BOOKS_' + code,
      code === 'PROVIDER_DENIED' || code.includes('DENIED') ? 403 : 409)
  }
  const client = {
    getPage: async (path: string) => {
      state.calls.push({ method: 'GET', path })
      if (!path.startsWith('/api/v1/workflows/policy/rules?')) throw Error('Unexpected synthetic paged GET ' + path)
      return { data: [], meta: { limit: 25, total: 0, hasMore: false, nextCursor: null, prevCursor: null } }
    },
    get: async (path: string) => {
      state.calls.push({ method: 'GET', path })
      if (path === '/api/v1/identity/teams' && refuseTeam) {
        refuseTeam = false
        if (mode === 'teamRefused') throw new ApiClientError('Team lookup failed', 'INTERNAL_ERROR', 503)
        return [{ id: BOOKS_CONNECTION_ALT, name: 'Another team' }]
      }
      if (path === '/api/v1/identity/teams') return [{ id: me.context.teamId, name: 'Synthetic team' },
        ...(mode === 'teamHomonyms' ? [{ id: BOOKS_CONNECTION_ALT, name: 'Synthetic team' }] : [])]
      if (path === '/api/v1/integrations/apps/xero') return app
      if (path === '/api/v1/finance/proposals/' + proposal.id && mode === 'proposal') return structuredClone(proposal)
      if (source(path, '/proposals')) return mode === 'proposal' && proposal.status === 'pending'
        ? [structuredClone(proposal)] : []
      const id = source(path)
      if (id) { fail(); const value = structuredClone(setups.get(id)!)
        if (readBarrier) await readBarrier
        return value }
      if (path.startsWith('/api/v1/finance/')) throw Error('Unexpected synthetic Finance GET ' + path)
      if (path.includes('/agents')) return []
      return []
    },
    post: async (path: string, body: unknown) => {
      state.calls.push({ method: 'POST', path, body }); fail()
      const prepareId = source(path, '/prepare')
      if (prepareId) { const value = { preparationId: prepareId === BOOKS_CONNECTION ? BOOKS_ID : BOOKS_ID_ALT,
        expiresAt: new Date(Date.now() + (state.mode === 'expired' ? -1000 : 120_000)).toISOString(),
        setup: structuredClone(setups.get(prepareId)!) } satisfies FinanceBooksPreparation
        if (prepareBarrier) await prepareBarrier
        return value }
      const retireId = source(path, '/retire')
      if (retireId) {
        if (state.mode === 'retireRefused')
          throw new ApiClientError('Synthetic retirement conflict', 'FINANCE_BOOKS_GENERATION_CONFLICT', 409)
        const current = setups.get(retireId)!
        current.binding!.retiredAt = new Date().toISOString()
        return { binding: structuredClone(current.binding), replayed: false, financialReadEnabled: false }
      }
      if (mode === 'proposal' && source(path, '/proposals/' + proposal.id + '/decision')) {
        const input = FinanceBooksOwnershipDecisionSchema.parse(body)
        if (input.intentHash !== proposal.intentHash) throw new Error('Incorrect ownership intent')
        if (input.decision === 'declined') proposal.status = 'declined'
        else {
          if (input.preparationId !== BOOKS_ID || input.exclusiveSalesOwnership !== true)
            throw new Error('Incorrect ownership preparation')
          const acceptedAt = new Date().toISOString()
          setup.binding = { generationId: BOOKS_GENERATION, connectionId: BOOKS_CONNECTION,
            nativeBooksId: BOOKS_ID, acceptedAt, retiredAt: null }
          proposal.status = 'completed'
          proposal.receipt = { generationId: BOOKS_GENERATION, connectionId: BOOKS_CONNECTION,
            acceptedAt, retiredAt: null, financialReadEnabled: false }
        }
        return structuredClone(proposal)
      }
      throw Error('Unexpected synthetic POST ' + path)
    },
    put: async (path: string, body: FinanceBooksConfigure) => {
      state.calls.push({ method: 'PUT', path, body }); fail()
      const id = source(path)
      if (!id || body.exclusiveSalesOwnership !== true) throw Error('Unexpected synthetic declaration')
      const current = setups.get(id)!
      current.binding = { generationId: BOOKS_GENERATION, connectionId: id, nativeBooksId: current.books.id,
        acceptedAt: new Date().toISOString(), retiredAt: null }
      return { binding: structuredClone(current.binding), replayed: false, financialReadEnabled: false }
    },
  } as unknown as ApiClient
  return { me, app, setup, setups, client, state, proposal,
    holdRead: () => { readBarrier = new Promise(done => { releaseRead = done }) },
    releaseRead: () => { readBarrier = null; releaseRead() },
    holdPrepare: () => { prepareBarrier = new Promise(done => { releasePrepare = done }) },
    releasePrepare: () => { prepareBarrier = null; releasePrepare() } }
}
