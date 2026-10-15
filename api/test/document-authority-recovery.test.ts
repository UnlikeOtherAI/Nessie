import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { buildDocumentEnvelope } from '@nessie/runtime'
import { classifyStreamResponse, runStreamConnectionLoop } from '../../admin/src/facades/threads/stream-retry.js'
import { readSseStream } from '../../admin/src/lib/sse.js'
import { createDocumentLane } from '../src/realtime/document-lane.js'

// Transport proof uses the actual client EOF policy/parser. Production stream
// registration and selected-team page grants have separate real-route tests.
test('document EOF recovers a suppressed final event through REST without a later live event', async () => {
  for (const failure of ['outage', 'revoked'] as const) {
    const pageId = randomUUID(), organizationId = randomUUID(), teamId = randomUUID(), userId = randomUUID()
    const scope = { pageId, organizationId, teamId, userId, spaceId: randomUUID(), clientId: randomUUID(),
      uoaIdentity: { subject: 'original-subject', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 3 } }
    let clock = 0, headSeq = 0, unavailable = false, revoked = false, cancelled = false
    let attempts = 0, controller: AbortController | undefined
    const bootstrapHeads: number[] = [], liveSequences: number[] = []
    const ordinaryOpenSizes: number[] = [], retiredSizes: number[] = []
    const canAccessOrganizationEvent = async (actor: { teamId?: string; uoaIdentity?: unknown }) => {
      assert.equal(actor.teamId, teamId)
      assert.deepEqual(actor.uoaIdentity, scope.uoaIdentity)
      if (unavailable) throw new Error('Controlled UOA outage')
      return !revoked
    }
    const lane = createDocumentLane({ now: () => clock,
      canAccessOrganizationEvent, canAccessKnowledgePage: async () => true })
    const app = Fastify()
    app.get('/health', () => ({ ok: true }))
    app.get('/bootstrap', (_request, reply) => revoked ? reply.code(403).send() : { headSeq })
    app.get('/live', async (request, reply) => {
      try {
        if (!(await canAccessOrganizationEvent(scope))) return reply.code(403).send()
      } catch { return reply.code(503).send() }
      reply.hijack()
      reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream' })
      reply.raw.write(': connected\n\n')
      const connection = { ...scope, kind: 'document' as const, response: reply.raw, saturated: false }
      lane.documentConnections.add(connection)
      request.raw.on('close', () => { lane.documentConnections.delete(connection) })
      return reply
    })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const deadline = setTimeout(() => { cancelled = true; controller?.abort() }, 5_000)
    try {
      assert.equal((await fetch(origin + '/health')).status, 200)
      await runStreamConnectionLoop({
        isCancelled: () => cancelled, random: () => 0,
        sleep: async () => { unavailable = false },
        attempt: async () => {
          attempts += 1
          controller = new AbortController()
          const response = await fetch(origin + '/live', { signal: controller.signal })
          const outcome = classifyStreamResponse(response)
          if (outcome !== 'connected' || !response.body) return outcome
          const snapshot = await fetch(origin + '/bootstrap')
          bootstrapHeads.push((await snapshot.json() as { headSeq: number }).headSeq)
          if (attempts === 1) {
            const notify = (seq: number) => lane.deliverDocumentNotification(buildDocumentEnvelope({
              pageId, organizationId, event: 'sheet.snapshot', data: { pageId, seq, versionId: randomUUID() },
            }))
            await notify(0)
            ordinaryOpenSizes.push(lane.documentConnections.size)
            clock += 5_001; headSeq = 1
            unavailable = failure === 'outage'; revoked = failure === 'revoked'
            await notify(1)
            retiredSizes.push(lane.documentConnections.size)
            // No notification follows this one. Only EOF can trigger recovery.
          } else {
            cancelled = true
            await response.body.cancel()
            return 'connected'
          }
          await readSseStream(response.body, (frame) => {
            if (frame.event === 'sheet.snapshot' && frame.data) {
              liveSequences.push((JSON.parse(frame.data) as { seq: number }).seq)
            }
          })
          return 'connected'
        },
      })
      assert.equal(attempts, 2)
      assert.deepEqual(ordinaryOpenSizes, [1], 'ordinary authorized streaming remains open')
      assert.deepEqual(retiredSizes, [0], 'the denied final event closes its transport')
      assert.deepEqual(liveSequences, [0], 'the denied event never reaches the client')
      assert.deepEqual(bootstrapHeads, failure === 'outage' ? [0, 1] : [0],
        'recovery reads the suppressed head; revoked authority cannot bootstrap it')
    } finally {
      clearTimeout(deadline)
      cancelled = true; controller?.abort()
      for (const connection of lane.documentConnections) connection.response.end?.()
      await app.close()
    }
  }
})
