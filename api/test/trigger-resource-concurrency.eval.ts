import assert from 'node:assert/strict'
import test from 'node:test'
import { triggerResourceApi } from './fixtures/trigger-resource-api.js'
import { setupTriggerResources } from '../../worker/test/db/trigger-resource-fixture.js'

test('overlapping signed resource reads retain their own identity and attempt', async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol)
    && ['127.0.0.1', '[::1]'].includes(db.hostname)
    && db.pathname === '/private_trigger_http_concurrency_test' && !db.searchParams.has('host'),
  'Use the dedicated loopback fixture database')
  const pool = Number(db.searchParams.get('connection_limit'))
  assert.ok(Number.isInteger(pool) && pool > 0 && pool <= 4, 'Bound the connection pool with connection_limit')

  const s = await setupTriggerResources(t)
  await s.prisma.knowledgeSpaceMember.deleteMany({
    where: { spaceId: s.privateSpaceId, userId: s.scope.userId },
  })
  let peak = 0
  const active = new Set<string>()
  const receipts = new Map<string, { requestId: string; actorId: string }>()
  const api = await triggerResourceApi(t, s.scope, s.authorId, {
    ordinaryManual: true,
    register(app) {
      app.addHook('preHandler', async request => {
        const attempt = request.headers['x-permissions-attempt']
        if (typeof attempt !== 'string') return
        const context = request.actorContext
        assert.ok(context)
        assert.ok(!receipts.has(attempt))
        receipts.set(attempt, { requestId: context.actionContext.requestId, actorId: context.actor.actorId })
        active.add(request.id)
        peak = Math.max(peak, active.size)
      })
      app.addHook('onResponse', async request => { active.delete(request.id) })
    },
  })
  await api.prepareEvidenceActors([s.authorId])
  const privateUrl = '/api/knowledge-base/pages/' + s.restrictedPage.id
  const [shared, withdrawn, control, collection] = await Promise.all([
    api.withEvidenceAttempt('owner-shared', () => api.observeRead(s.sharedPage.id)),
    api.withEvidenceAttempt('owner-withdrawn', () => api.observeRead(s.restrictedPage.id)),
    api.withEvidenceAttempt('author-control', () => api.observeRecipient(privateUrl, s.authorId)),
    api.withEvidenceAttempt('author-collection', () =>
      api.observeSignedResource('GET', '/api/knowledge-base/spaces/' + s.privateSpaceId + '/pages',
        undefined, s.authorId)),
  ])
  assert.deepEqual([shared.status, withdrawn.status, control.status, collection.status], [200, 403, 200, 200])
  assert.ok(control.body.includes(s.restrictedText))
  assert.ok(!withdrawn.body.includes(s.restrictedText))
  assert.deepEqual([...receipts.keys()].sort(), ['author-collection', 'author-control', 'owner-shared', 'owner-withdrawn'])
  const responses = { 'owner-shared': shared, 'owner-withdrawn': withdrawn,
    'author-control': control, 'author-collection': collection }
  assert.equal(new Set(Object.values(responses).map(response => response.requestId)).size, 4)
  for (const [attempt, response] of Object.entries(responses)) {
    const actorId = attempt.startsWith('author') ? s.authorId : s.scope.userId
    assert.deepEqual(receipts.get(attempt), { requestId: response.requestId, actorId })
  }
  assert.ok(peak >= 2, 'at least two authenticated resource handlers overlapped')
  t.diagnostic(JSON.stringify({ signedResponses: 4, distinctRequestIds: 4, peak }))
})
