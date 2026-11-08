import { createClientsFinanceFixture } from '../clients-finance/fixtures.mjs'
const answer = (route, data) => route.fulfill({ status: 200, contentType: 'application/json',
  body: JSON.stringify({ data }) })
const refuse = (route, status, code) => route.fulfill({ status, contentType: 'application/json',
  body: JSON.stringify({ error: { code, message: 'Fixture refusal' } }) })
const field = value => ({ value, source: { kind: 'entered' } })
export const fixtureDraftId = '44444444-4444-4444-8444-444444444444'
export const fixtureContent = reference => ({ schemaVersion: 1,
  billTo: { role: 'business', reference, commercial: { legalName: field('Retained legal debtor') } },
  payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {}, currency: null,
  issueDate: null, dueDate: null, terms: null, lines: [], evidence: [] })
const stable = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item)
/** Real router/shell. Unknown Finance paths and methods fail explicitly. No economic/provider effects. */
export const createFinanceDraftFixture = () => {
  const base = createClientsFinanceFixture()
  const rows = new Map(); const receipts = new Map(); const attempts = []
  let view = true; let actions = { create: true, edit: true, revoke: true }
  let lose = false; let refuseStorageAttempt = false; let filesDenied = false; let metadataDenied = false
  let hold = null; let release = () => {}; let heldReady = Promise.resolve(); let notify = () => {}
  const delivered = []
  const receipt = (id, key, revision, action) => ({ operationId: key, key, contractVersion: 1,
    inputHash: 'a'.repeat(64), draftId: id, revision, action, outcome: 'committed',
    committedAt: '2026-11-08T00:00:00Z', actor: { type: 'user', id: base.ids.colleague, subject: null },
    eventSequence: String(receipts.size + 1) })
  const record = (id, content, revision = 1, savedReceipt = receipt(id, id, revision, 'create')) => ({
    id, organizationId: base.binding.organizationId, teamId: base.binding.teamId, revision,
    content: structuredClone(content), createdAt: '2026-11-08T00:00:00Z', savedAt: '2026-11-08T00:00:00Z',
    deletedAt: null, preview: null, validation: { issueReadiness: 'unavailable', obligation: false,
      reasons: ['jurisdiction_rules_unavailable', 'currency_missing', 'lines_missing'] },
    referenceObservations: [{ reference: content.billTo.reference, role: content.billTo.role,
      authorityVersion: '1', schemaVersion: '1', recordVersion: '1', observedAt: '2026-11-08T00:00:00Z' }],
    lastSavedReceipt: savedReceipt,
  })
  const seed = (id = fixtureDraftId, content = fixtureContent(base.reference('business'))) => {
    rows.set(id, record(id, content)); return id
  }
  seed()
  return { ...base, rows, receipts, attempts, delivered, seed,
    setActions: next => { actions = { ...actions, ...next } }, setView: value => { view = value },
    loseNextResponse: () => { lose = true }, refuseNextWrite: () => { refuseStorageAttempt = true },
    denyFiles: value => { filesDenied = value }, denyMetadata: value => { metadataDenied = value },
    competingSave: id => { const row = rows.get(id); row.revision++; row.content.terms = field('Other tab accepted words') },
    tombstone: id => { const row = rows.get(id); row.revision++; row.deletedAt = '2026-11-08T01:00:00Z' },
    holdDraftReads: () => { hold = new Promise(done => { release = done }); heldReady = new Promise(done => { notify = done }) },
    waitForDraftRead: () => heldReady,
    releaseDraftReads: () => { hold = null; release() },
    async respond(route, request) {
      const url = new URL(request.url()); const path = url.pathname; const method = request.method()
      if (!path.startsWith('/api/finance/drafts')) return base.respond(route, request)
      base.calls.push({ pathname: path, query: Object.fromEntries(url.searchParams), method })
      if (!view) return refuse(route, 403, 'FINANCE_DRAFT_FORBIDDEN')
      if (path === '/api/finance/drafts/capabilities' && method === 'GET')
        return answer(route, { contractVersion: 1, organizationId: base.binding.organizationId,
          teamId: base.binding.teamId, actions: { ...actions } })
      const recovery = path.match(/^\/api\/finance\/drafts\/receipts\/([^/]+)$/)
      if (recovery && method === 'GET') return answer(route, { receipt: receipts.get(recovery[1])?.receipt ?? null })
      if (path === '/api/finance/drafts' && method === 'GET') {
        const filter = ['authorityBindingId', 'nativeObjectId', 'nativeRecordId'].filter(key => url.searchParams.has(key))
        if (filter.length && filter.length !== 3) return refuse(route, 400, 'VALIDATION_ERROR')
        const all = [...rows.values()].filter(row => !row.deletedAt && (!filter.length || filter.every(key =>
          row.content.billTo.reference[key] === url.searchParams.get(key)))).sort((a,b) => a.id.localeCompare(b.id))
        const after = url.searchParams.get('afterId'); const start = after ? all.findIndex(row => row.id === after) + 1 : 0
        const page = all.slice(start, start + Number(url.searchParams.get('limit') ?? 25))
        const next = start + page.length < all.length ? page.at(-1).id : null
        return answer(route, { drafts: page.map(({ content, ...row }) => ({ ...row, billTo: content.billTo })),
          nextAfterId: next, coverage: next ? 'page' : 'exhausted', financialMeaning: 'draft_intent_only' })
      }
      const metadata = path.match(/^\/api\/finance\/drafts\/([^/]+)\/files\/([^/]+)\/metadata$/)
      if (metadata && method === 'GET') {
        if (metadataDenied) return refuse(route, 403, 'FINANCE_DRAFT_FILE_FORBIDDEN')
        return answer(route, { id: metadata[2], filename: 'Original evidence.txt', mime: 'text/plain', sizeBytes: '27' })
      }
      const file = path.match(/^\/api\/finance\/drafts\/([^/]+)\/files\/([^/]+)$/)
      if (file && method === 'GET') {
        if (filesDenied) return refuse(route, 403, 'FINANCE_DRAFT_FILE_FORBIDDEN')
        return route.fulfill({ status: 200, contentType: 'text/plain', body: 'Permitted original evidence',
          headers: { 'cache-control': 'private, no-store', 'content-disposition': 'attachment; filename="evidence.txt"' } })
      }
      const exact = path.match(/^\/api\/finance\/drafts\/([^/]+)$/)
      if (!exact || !['GET', 'PUT', 'DELETE'].includes(method))
        throw new Error('Unknown Finance draft fixture request: ' + method + ' ' + path)
      const id = exact[1]; const row = rows.get(id)
      if (method === 'GET') {
        if (!row) return refuse(route, 404, 'FINANCE_DRAFT_NOT_FOUND')
        const snapshot = structuredClone(row); const barrier = hold
        if (barrier) { notify(); await barrier }
        if (snapshot.deletedAt) return refuse(route, 410, 'FINANCE_DRAFT_GONE')
        delivered.push({ id, revision: snapshot.revision }); return answer(route, snapshot)
      }
      const body = request.postDataJSON(); attempts.push({ method, body: structuredClone(body) })
      if (refuseStorageAttempt) { refuseStorageAttempt = false; return route.abort('failed') }
      const action = method === 'DELETE' ? 'revoke' : body.expectedRevision === 0 ? 'create' : 'edit'
      if (!actions[action]) return refuse(route, 403, 'FINANCE_DRAFT_FORBIDDEN')
      const previous = receipts.get(body.key); const signature = stable({ method, body })
      if (previous) return previous.signature !== signature ? refuse(route, 409, 'FINANCE_DRAFT_KEY_CONFLICT')
        : answer(route, { receipt: previous.receipt, replayed: true })
      if (row?.deletedAt) return refuse(route, 410, 'FINANCE_DRAFT_GONE')
      if ((row?.revision ?? 0) !== body.expectedRevision) return refuse(route, 409, 'FINANCE_DRAFT_REVISION_CONFLICT')
      const revision = (row?.revision ?? 0) + 1
      const committed = receipt(id, body.key, revision, method === 'DELETE' ? 'delete' : row ? 'save' : 'create')
      const next = record(id, method === 'DELETE' ? row.content : body.content, revision, committed)
      if (method === 'DELETE') next.deletedAt = '2026-11-08T01:00:00Z'
      rows.set(id, next); receipts.set(body.key, { receipt: committed, signature })
      if (lose) { lose = false; return route.abort('failed') }
      return answer(route, { receipt: committed, replayed: false })
    },
  }
}
