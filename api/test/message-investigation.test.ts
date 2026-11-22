import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { InvestigationSelectionSchema } from '@nessie/schemas'
import { admitInvestigation, InvestigationRefused } from '../src/routes/message-investigation.js'
import type { RouteDeps } from '../src/routes/types.js'

test('admission binds the URL to its posted page, source thread, reply root and selected team', async () => {
  const messageId = '00000000-0000-4000-8000-000000000001'
  const selection = { kind: 'search', messageId, query: 'local weather', page: 1, url: 'https://example.org/report' }
  let rootMessageId = messageId
  let teamId: string | null = 'team'
  let visible = true
  const deps = { prisma: { message: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
    assert.equal(where.id, messageId)
    assert.equal(where.threadId, 'thread')
    assert.equal(where.deletedAt, null)
    assert.deepEqual(where.thread, { channelId: 'room', channel: { organizationId: 'org' } })
    return visible ? { role: 'assistant', id: messageId, rootMessageId: null, metadata: { webSearch: {
      schemaVersion: 1, query: selection.query, page: 1, count: 1, provider: 'test', hasMore: false,
      results: [{ title: 'Weather', position: 1, url: selection.url }],
    } } } : null
  } } } } as unknown as RouteDeps
  const app = Fastify()
  app.post('/', async (request, reply) => {
    try {
      const actor = { tenant: { organizationId: 'org', teamId } } as AuthorizedActionContext
      return await admitInvestigation(deps, actor, {
        selection: InvestigationSelectionSchema.parse(request.body), threadId: 'thread', channelId: 'room',
        rootMessageId, requestId: request.id,
      }, reply)
    } catch (error) {
      if (error instanceof InvestigationRefused) return reply
      throw error
    }
  })
  const send = (body = selection) => app.inject({ method: 'POST', url: '/', payload: body })
  try {
    assert.deepEqual((await send()).json(), { selection })
    assert.equal((await send({ ...selection, url: 'https://example.org/missing' })).statusCode, 409)
    rootMessageId = 'other-root'
    assert.equal((await send()).statusCode, 409)
    rootMessageId = messageId
    visible = false
    assert.equal((await send()).statusCode, 409)
    visible = true
    teamId = null
    assert.equal((await send()).statusCode, 409)
  } finally {
    await app.close()
  }
})
