import { sealTriggerSigningSecret } from '@nessie/team-admin/trigger-signing-secret'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify, { type FastifyRequest } from 'fastify'
import { dispatchAgentTrigger } from '../src/services/trigger-dispatch.js'
import { registerTriggerIntakeRoutes } from '../src/routes/trigger-intake.js'
import type { RouteDeps } from '../src/routes/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
runDatabaseTest('signed Sentry intake refuses bypasses, strips private fields and deduplicates raw replays', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'sentry-intake-' + randomUUID() } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Nessie' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Engineering' } })
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, slug: randomUUID(), label: 'Sentry' } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Sentry', organizationId: organization.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const secret = randomUUID()
  const key = randomUUID()
  const settings = { organizationSlug: 'unlikeotherai', mode: 'new_issues', projectId: project.id,
    boardId: randomUUID(), bugTypeId: randomUUID(), routes: [{ projectSlug: 'nessie-server', epicId: randomUUID() }] }
  const trigger = await prisma.agentTrigger.create({ data: { type: 'webhook', agentId: agent.id,
    targetChannelId: channel.id, targetThreadId: thread.id, signingSecretCiphertext: sealTriggerSigningSecret(secret),
    config: { apiKey: key, sentry: settings } } })
  assert.equal(trigger.signingSecret, null)
  assert.ok(trigger.signingSecretCiphertext)
  assert.ok(!JSON.stringify(trigger).includes(secret))
  const app = Fastify()
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, raw, done) => {
    Object.assign(request, { rawBody: raw })
    try { done(null, JSON.parse(String(raw))) } catch (error) { done(error as Error) }
  })
  registerTriggerIntakeRoutes(app, { prisma, isJsonContentType: () => true,
    readFirstHeader: (request: FastifyRequest, names: string[]) => {
      for (const name of names) { const value = request.headers[name]; if (typeof value === 'string') return value }
      return undefined
    }, readWebhookApiKey: () => key,
    requireActorContext: () => null, requireOrgAdmin: () => false } as unknown as RouteDeps)
  await app.ready()
  const issue = { id: '123', shortId: 'SERVER-1', title: 'HTTP 404', level: 'error',
    web_url: 'https://unlikeotherai.sentry.io/issues/123/', project: { slug: 'nessie-server' },
    firstSeen: '2026-11-10T09:00:00Z', lastSeen: '2026-11-10T10:00:00Z', count: '3',
    request: { secret: 'must-not-be-stored' } }
  const raw = JSON.stringify({ action: 'created', data: { issue } }, null, 2)
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('hex')
  const send = (body: string, signature: string | undefined = sign(body), extra: Record<string, string> = {}) => app.inject({
    method: 'POST', url: '/api/triggers/' + trigger.id + '/webhook', payload: body,
    headers: { 'content-type': 'application/json', 'sentry-hook-resource': 'issue',
      ...(signature === undefined ? {} : { 'sentry-hook-signature': signature }), ...extra } })
  const jobs = () => prisma.queueJob.findMany({ where: { topic: 'trigger.webhook.dispatch',
    payload: { path: ['triggerId'], equals: trigger.id } } })
  try {
    assert.equal((await send(raw, '')).statusCode, 401)
    assert.equal((await send(raw, '0'.repeat(64))).statusCode, 401)
    assert.equal((await send(raw + ' ', sign(raw))).statusCode, 401, 'signature covers the exact raw bytes')
    assert.equal((await app.inject({ method: 'POST', url: '/api/triggers/webhook', payload: {},
      headers: { authorization: 'Bearer ' + key } })).statusCode, 403, 'bearer key cannot bypass Sentry HMAC')
    const manual = await dispatchAgentTrigger(prisma, { source: 'manual', triggerId: trigger.id })
    assert.deepEqual(manual, { kind: 'rejected', reason: 'sentry_webhook_not_fireable' })
    assert.equal((await jobs()).length, 0)
    const accepted = await send(raw)
    assert.equal(accepted.statusCode, 202)
    const replay = await send(raw, sign(raw), { 'x-request-id': randomUUID(), 'x-nessie-delivery-id': randomUUID() })
    assert.equal(replay.json().data.existing, true, 'unsigned request headers cannot defeat replay protection')
    const queued = await jobs()
    assert.equal(queued.length, 1)
    assert.doesNotMatch(JSON.stringify(queued), /must-not-be-stored/)
    assert.equal((queued[0]!.payload as { payload: { issueId: string } }).payload.issueId, '123')
    const ignored = await send(JSON.stringify({ action: 'resolved', data: { issue } }))
    assert.equal(ignored.json().data.ignored, true)
    const other = await send(JSON.stringify({ action: 'created', data: { issue: { ...issue,
      project: { slug: 'unrouted' } } } }))
    assert.equal(other.json().data.ignored, true)
    assert.equal((await jobs()).length, 1)
    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { status: 'paused' } })
    assert.equal((await send(raw)).statusCode, 409)
  } finally {
    await app.close()
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['triggerId'], equals: trigger.id } } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
