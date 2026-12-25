import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { applyDelta, canonicalJsonHash } from '../src/lib/native-delta/codec.js'
import { registerNativeDeltaHook } from '../src/lib/native-delta/hook.js'
import { sweepExpiredNativeDeltaSnapshots } from '../src/lib/native-delta/store.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const TEST_SECRET = 'native-delta-db-test-encryption-key-0123456789'

const makeActor = (orgId: string, teamId: string, userId: string): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: orgId, teamId },
  actionContext: { uoaIdentity: undefined },
} as unknown as AuthorizedActionContext)

/** Pads a payload above the 512-byte snapshot threshold so patches are always emitted in tests. */
const padPayload = (items: Array<Record<string, unknown>>) => ({
  data: items,
  meta: {
    description: 'Native delta snapshot test payload covering edits, additions, and removals cleanly.',
    padding: 'x'.repeat(520),
  },
})

dbTest('HTTP nd1 delta hook handles all non-admin domains, edits, POST table queries, exclusions, and tenant isolation', async (t) => {
  const prisma = new PrismaClient()
  const orgId = randomUUID()
  const teamA = randomUUID()
  const teamB = randomUUID()
  const userA = randomUUID()
  const userB = randomUUID()

  const domainState: Record<string, unknown> = {
    channels: padPayload([
      { id: 'ch-1', label: 'general', topic: 'Initial topic', unreadCount: 0 },
      { id: 'ch-2', label: 'design', topic: 'Reviews', unreadCount: 2 },
    ]),
    favorites: padPayload([{ id: 'fav-1', label: 'general', kind: 'channel' }]),
    alerts: padPayload([{ id: 'al-1', title: 'Mentioned in general', read: false }]),
    agents: padPayload([{ id: 'ag-1', name: 'Helper', status: 'idle', role: 'ops' }]),
    projects: padPayload([{ id: 'pr-1', name: 'Nessie Native', status: 'active' }]),
    boards: padPayload([{ id: 'bd-1', name: 'Sprint Board', columns: [{ id: 'col-1', name: 'Todo' }] }]),
    tasks: padPayload([
      { id: 'tk-1', title: 'Cache reads', status: 'todo', priority: 'medium', commentCount: 1 },
      { id: 'tk-2', title: 'Ship deltas', status: 'in_progress', priority: 'high', commentCount: 0 },
    ]),
    docs: padPayload([{ id: 'doc-1', title: 'Architecture', markdown: 'v1 body', revision: 1 }]),
    dashboards: padPayload([{ id: 'db-1', title: 'Team Pulse', revision: 1, widgets: [{ id: 'w-1', title: 'Open' }] }]),
    conversations: padPayload([{ id: 'cv-1', state: 'needs_reply', topic: 'Billing question', revision: 1 }]),
    contacts: padPayload([{ recordId: 'ct-1', name: 'Acme Corp', stage: 'lead' }]),
    contactLists: padPayload([{ id: 'cl-1', name: 'VIPs', memberCount: 3 }]),
    outbox: padPayload([{ id: 'ob-1', subject: 'Welcome', status: 'queued' }]),
    teamWeek: padPayload([
      { userId: userA, displayName: 'Ada', blocks: [{ id: 'ev-1', title: 'Standup' }] },
      { userId: userB, displayName: 'Grace', blocks: [] },
    ]),
    devWork: padPayload([{ taskId: 'dw-1', title: 'Fix delta hook', state: 'open' }]),
    familyLists: padPayload([{ id: 'fl-1', name: 'Groceries', items: [{ id: 'fi-1', text: 'Milk', done: false }] }]),
    tableRows: padPayload([
      { id: 'row-1', cells: { name: 'Alpha', score: 10 } },
      { id: 'row-2', cells: { name: 'Beta', score: 20 } },
    ]),
    tableFilteredRows: padPayload([{ id: 'row-2', cells: { name: 'Beta', score: 20 } }]),
    docAccessRevoked: false,
  }

  let activeActor = makeActor(orgId, teamA, userA)
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    ;(request as unknown as { actorContext?: AuthorizedActionContext }).actorContext = activeActor
  })
  registerNativeDeltaHook(app, { prisma, encryptionKeyRing: TEST_SECRET })

  const routes: Array<[string, keyof typeof domainState]> = [
    ['/api/v1/messaging/channels', 'channels'],
    ['/api/v1/messaging/favorites', 'favorites'],
    ['/api/v1/messaging/alerts/summary', 'alerts'],
    ['/api/v1/agents', 'agents'],
    ['/api/v1/tasks/projects', 'projects'],
    ['/api/v1/tasks/projects/00000000-0000-4000-8000-000000000001/boards', 'boards'],
    ['/api/v1/tasks', 'tasks'],
    ['/api/v1/knowledge/spaces', 'docs'],
    ['/api/v1/integrations/dashboards', 'dashboards'],
    ['/api/v1/comms/conversations', 'conversations'],
    ['/api/v1/comms/contacts', 'contacts'],
    ['/api/v1/comms/contact-lists', 'contactLists'],
    ['/api/v1/comms/outbox/items', 'outbox'],
    ['/api/v1/comms/calendar/team-week', 'teamWeek'],
    ['/api/v1/executors/dev/work', 'devWork'],
    ['/api/v1/tasks/projects/00000000-0000-4000-8000-000000000001/boards/00000000-0000-4000-8000-000000000002/tasks', 'familyLists'],
  ]
  for (const [url, key] of routes) {
    if (url === '/api/v1/messaging/channels') {
      app.get(url, async (_req, reply) => {
        reply.header('Vary', 'Origin')
        if (activeActor.tenant.teamId === teamB) {
          return padPayload([{ id: 'ch-b-1', label: 'team-b-only', topic: 'Private Team B', unreadCount: 0 }])
        }
        if (activeActor.actor.actorId === userB) {
          return padPayload([{ id: 'ch-u-b', label: 'user-b-view', topic: 'Private User B', unreadCount: 0 }])
        }
        return domainState[key]
      })
    } else {
      app.get(url, async () => domainState[key])
    }
  }
  app.get('/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001', async (_req, reply) => {
    if (domainState.docAccessRevoked) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Revoked' } })
    return domainState.docs
  })
  app.post('/api/v1/tables/00000000-0000-4000-8000-000000000001/query', async (request) => {
    const body = (request.body ?? {}) as { filter?: string }
    return body.filter === 'beta' ? domainState.tableFilteredRows : domainState.tableRows
  })
  const excludedUrls = [
    '/api/v1/finance/terms/status',
    '/api/v1/billing/summary',
    '/api/v1/billing-platform/admin/overview',
    '/api/v1/billing-platform/storage/quotas',
    '/api/v1/ops/status',
    '/api/v1/comms/mail/accounts',
    '/api/v1/comms/agent-email/approvals/00000000-0000-4000-8000-000000000001/draft',
    '/api/v1/comms/agents/00000000-0000-4000-8000-000000000001/mailbox/messages',
    '/api/v1/comms/crm/objects/1/records/2/relations/pending',
    '/api/v1/messaging/alerts',
    '/api/v1/tasks/shared-boards/00000000-0000-4000-8000-000000000001',
    '/api/v1/dev/builds',
    '/api/v1/executors/dev/machines/t3-sessions',
    '/api/v1/executors/00000000-0000-4000-8000-000000000001/coding-sessions',
    '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/public-link',
  ]
  for (const excluded of excludedUrls) {
    app.get(excluded, async () => padPayload([{ id: 'secret', token: 'never-cache' }]))
  }

  const createdSnapshotIds: string[] = []
  t.after(async () => {
    await app.close()
    if (createdSnapshotIds.length > 0) {
      await prisma.nativeDeltaSnapshot.deleteMany({ where: { id: { in: createdSnapshotIds } } })
    }
    await prisma.$disconnect()
  })

  // 1. Native-only opt-in: requests WITHOUT X-Nessie-Native-Delta receive zero delta headers.
  const webRes = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels' })
  assert.equal(webRes.statusCode, 200)
  assert.equal(webRes.headers['x-nessie-delta-mode'], undefined)
  assert.equal(webRes.headers['x-nessie-delta-base'], undefined)

  // 2. Excluded domains NEVER emit delta headers or write snapshots even WITH X-Nessie-Native-Delta: 1.
  for (const excluded of excludedUrls) {
    const res = await app.inject({ method: 'GET', url: excluded, headers: { 'x-nessie-native-delta': '1' } })
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['x-nessie-delta-mode'], undefined, `excluded route must not delta: ${excluded}`)
    assert.equal(res.headers['x-nessie-delta-base'], undefined, `excluded route must not snapshot: ${excluded}`)
  }

  // 3. Every non-admin GET domain: full -> 304 not-modified -> edit produces patch reconstructing target.
  const mutations: Record<string, () => void> = {
    channels: () => {
      domainState.channels = padPayload([
        { id: 'ch-1', label: 'general', topic: 'Edited topic ✨', unreadCount: 1 },
        { id: 'ch-2', label: 'design', topic: 'Reviews', unreadCount: 2 },
      ])
    },
    favorites: () => {
      domainState.favorites = padPayload([
        { id: 'fav-1', label: 'general', kind: 'channel' },
        { id: 'fav-2', label: 'design', kind: 'channel' },
      ])
    },
    alerts: () => { domainState.alerts = padPayload([{ id: 'al-1', title: 'Mentioned in general', read: true }]) },
    agents: () => { domainState.agents = padPayload([{ id: 'ag-1', name: 'Helper v2', status: 'running', role: 'ops' }]) },
    projects: () => { domainState.projects = padPayload([{ id: 'pr-1', name: 'Nessie Native (Updated)', status: 'active' }]) },
    boards: () => {
      domainState.boards = padPayload([
        { id: 'bd-1', name: 'Sprint Board', columns: [{ id: 'col-1', name: 'In Progress' }] },
      ])
    },
    tasks: () => {
      domainState.tasks = padPayload([
        { id: 'tk-1', title: 'Cache reads (edited)', status: 'done', priority: 'urgent', commentCount: 2 },
        { id: 'tk-2', title: 'Ship deltas', status: 'in_progress', priority: 'high', commentCount: 0 },
      ])
    },
    docs: () => { domainState.docs = padPayload([{ id: 'doc-1', title: 'Architecture', markdown: 'v2 edited body', revision: 2 }]) },
    dashboards: () => {
      domainState.dashboards = padPayload([
        { id: 'db-1', title: 'Team Pulse', revision: 2, widgets: [{ id: 'w-1', title: 'Resolved' }] },
      ])
    },
    conversations: () => {
      domainState.conversations = padPayload([
        { id: 'cv-1', state: 'waiting_on_customer', topic: 'Billing question (updated)', revision: 2 },
      ])
    },
    contacts: () => { domainState.contacts = padPayload([{ recordId: 'ct-1', name: 'Acme Corp', stage: 'customer' }]) },
    contactLists: () => { domainState.contactLists = padPayload([{ id: 'cl-1', name: 'VIP Clients', memberCount: 4 }]) },
    outbox: () => { domainState.outbox = padPayload([{ id: 'ob-1', subject: 'Welcome (edited)', status: 'sent' }]) },
    teamWeek: () => {
      domainState.teamWeek = padPayload([
        { userId: userA, displayName: 'Ada', blocks: [{ id: 'ev-1', title: 'Standup (moved)' }] },
        { userId: userB, displayName: 'Grace', blocks: [] },
      ])
    },
    devWork: () => { domainState.devWork = padPayload([{ taskId: 'dw-1', title: 'Fix delta hook', state: 'done' }]) },
    familyLists: () => {
      domainState.familyLists = padPayload([
        { id: 'fl-1', name: 'Groceries', items: [{ id: 'fi-1', text: 'Milk', done: true }] },
      ])
    },
  }

  for (const [url, key] of routes) {
    const first = await app.inject({ method: 'GET', url, headers: { 'x-nessie-native-delta': '1' } })
    assert.equal(first.statusCode, 200, url)
    assert.equal(first.headers['x-nessie-delta-mode'], 'full', url)
    const etag = String(first.headers['etag'])
    const baseId = String(first.headers['x-nessie-delta-base'])
    assert.ok(etag.startsWith('W/"nd1-'), url)
    createdSnapshotIds.push(baseId)
    const baseBody = first.json()

    const second = await app.inject({
      method: 'GET', url,
      headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
    })
    assert.equal(second.statusCode, 304, `expected 304 for unchanged ${url}`)
    assert.equal(second.headers['x-nessie-delta-mode'], 'not-modified', url)

    mutations[key]!()
    const third = await app.inject({
      method: 'GET', url,
      headers: { 'x-nessie-native-delta': '1', 'if-none-match': etag, 'x-nessie-delta-base': baseId },
    })
    assert.equal(third.statusCode, 200, url)
    assert.equal(third.headers['x-nessie-delta-mode'], 'patch', `expected patch after edit on ${url}`)
    createdSnapshotIds.push(String(third.headers['x-nessie-delta-base']))
    const merged = applyDelta(baseBody, third.json())
    assert.deepEqual(merged, domainState[key], `reconstructed payload mismatch on ${url}`)
    assert.equal(canonicalJsonHash(merged), String(third.headers['x-nessie-delta-hash']), url)
  }

  // 4. POST /api/v1/tables/:id/query: 200 {"$d":"nm"} on unchanged, patch on edit, distinct bodies isolated
  const tableUrl = '/api/v1/tables/00000000-0000-4000-8000-000000000001/query'
  const t1 = await app.inject({
    method: 'POST', url: tableUrl, payload: { filter: 'all' }, headers: { 'x-nessie-native-delta': '1' },
  })
  assert.equal(t1.statusCode, 200)
  const t1Etag = String(t1.headers['etag'])
  const t1Base = String(t1.headers['x-nessie-delta-base'])
  createdSnapshotIds.push(t1Base)

  const t2 = await app.inject({
    method: 'POST', url: tableUrl, payload: { filter: 'all' },
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': t1Etag, 'x-nessie-delta-base': t1Base },
  })
  assert.equal(t2.statusCode, 200)
  assert.equal(t2.headers['x-nessie-delta-mode'], 'not-modified')
  assert.deepEqual(t2.json(), { $d: 'nm' })

  const tOther = await app.inject({
    method: 'POST', url: tableUrl, payload: { filter: 'beta' },
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': t1Etag, 'x-nessie-delta-base': t1Base },
  })
  assert.equal(tOther.statusCode, 200)
  assert.equal(tOther.headers['x-nessie-delta-mode'], 'full')
  assert.deepEqual(tOther.json(), domainState.tableFilteredRows)
  if (tOther.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(tOther.headers['x-nessie-delta-base']))

  domainState.tableRows = padPayload([
    { id: 'row-1', cells: { name: 'Alpha', score: 99 } },
    { id: 'row-2', cells: { name: 'Beta', score: 20 } },
  ])
  const t3 = await app.inject({
    method: 'POST', url: tableUrl, payload: { filter: 'all' },
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': t1Etag, 'x-nessie-delta-base': t1Base },
  })
  assert.equal(t3.statusCode, 200)
  assert.equal(t3.headers['x-nessie-delta-mode'], 'patch')
  assert.deepEqual(applyDelta(t1.json(), t3.json()), domainState.tableRows)
  if (t3.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(t3.headers['x-nessie-delta-base']))

  // 5. Revoked access returns 403, never 304
  const doc1 = await app.inject({
    method: 'GET', url: '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001',
    headers: { 'x-nessie-native-delta': '1' },
  })
  const docEtag = String(doc1.headers['etag'])
  const docBase = String(doc1.headers['x-nessie-delta-base'])
  createdSnapshotIds.push(docBase)
  domainState.docAccessRevoked = true
  const docRevoked = await app.inject({
    method: 'GET', url: '/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001',
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': docEtag, 'x-nessie-delta-base': docBase },
  })
  assert.equal(docRevoked.statusCode, 403)

  // 6. Cross-team AND cross-user isolation separately + Vary Origin preservation + 3-device content-hash dedupe
  const chA = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels', headers: { 'x-nessie-native-delta': '1' } })
  const chAEtag = String(chA.headers['etag'])
  const chABase = String(chA.headers['x-nessie-delta-base'])
  assert.ok(String(chA.headers['vary']).includes('Origin'), 'Vary must preserve CORS Origin')
  createdSnapshotIds.push(chABase)

  // Multi-device unchanged reads reuse the same snapshot id instead of thrashing inserts
  const chADevice2 = await app.inject({ method: 'GET', url: '/api/v1/messaging/channels', headers: { 'x-nessie-native-delta': '1' } })
  assert.equal(String(chADevice2.headers['x-nessie-delta-base']), chABase, 'identical content must reuse snapshot id')

  // Build-evidence header bypasses delta snapshot
  const buildEv = await app.inject({
    method: 'GET', url: '/api/v1/executors/dev/work',
    headers: { 'x-nessie-native-delta': '1', 'x-nessie-build-evidence': '1' },
  })
  assert.equal(buildEv.headers['x-nessie-delta-base'], undefined)

  // Same team, DIFFERENT user must NOT hit User A's snapshot
  activeActor = makeActor(orgId, teamA, userB)
  const crossUser = await app.inject({
    method: 'GET', url: '/api/v1/messaging/channels',
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': chAEtag, 'x-nessie-delta-base': chABase },
  })
  assert.equal(crossUser.statusCode, 200)
  assert.equal(crossUser.headers['x-nessie-delta-mode'], 'full')
  assert.equal((crossUser.json() as { data: Array<{ id: string }> }).data[0]?.id, 'ch-u-b')
  if (crossUser.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(crossUser.headers['x-nessie-delta-base']))

  // Same user, DIFFERENT team must NOT hit Team A's snapshot
  activeActor = makeActor(orgId, teamB, userA)
  const crossReplay = await app.inject({
    method: 'GET', url: '/api/v1/messaging/channels',
    headers: { 'x-nessie-native-delta': '1', 'if-none-match': chAEtag, 'x-nessie-delta-base': chABase },
  })
  assert.equal(crossReplay.statusCode, 200)
  assert.equal(crossReplay.headers['x-nessie-delta-mode'], 'full')
  assert.equal((crossReplay.json() as { data: Array<{ id: string }> }).data[0]?.id, 'ch-b-1')
  if (crossReplay.headers['x-nessie-delta-base']) createdSnapshotIds.push(String(crossReplay.headers['x-nessie-delta-base']))

  // 7. Expired snapshot sweep deletes expired rows
  const expiredId = randomUUID()
  await prisma.nativeDeltaSnapshot.create({
    data: {
      id: expiredId, scopeHash: 'expired-scope', requestHash: 'expired-req',
      contentHash: '0'.repeat(64), payload: 'expired', byteSize: 10,
      expiresAt: new Date(Date.now() - 60_000),
    },
  })
  assert.ok((await sweepExpiredNativeDeltaSnapshots(prisma)) >= 1)
  assert.equal(await prisma.nativeDeltaSnapshot.findUnique({ where: { id: expiredId } }), null)
})
