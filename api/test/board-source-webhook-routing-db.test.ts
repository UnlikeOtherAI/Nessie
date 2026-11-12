import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { type BoardSourceAdapter, clearBoardSourceAdapters, registerBoardSourceAdapter } from '@nessie/board-sources'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const fixture = async (t: import('node:test').TestContext, count: number) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Webhook routing fixture' } })
  const user = await prisma.user.create({ data: {} })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Webhook routing' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local fixture' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: user.id, selectedTeamId: team.id, provider: 'jira', externalAccountId: randomUUID() } })
  const epochData = { connectionId: connection.id, organizationId: org.id, teamId: team.id,
    ownerUserId: user.id, authorizerOrigin: captureActorAuthorityReference(actor),
    keyVersion: 'fixture', accessTokenCiphertext: 'never-decrypted-by-intake' }
  const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: epochData })
  await prisma.boardSourceConnection.update({ where: { id: connection.id }, data: { currentAuthorityEpochId: epoch.id } })
  const tokens = Array.from({ length: count }, () => randomUUID())
  const ids = Array.from({ length: count }, () => randomUUID()).sort()
  await prisma.boardSource.createMany({ data: ids.map((id, index) => ({ id, organizationId: org.id,
    projectId: project.id, connectionId: connection.id, provider: 'jira' as const, name: 'Synthetic Jira site',
    createdByUserId: user.id, container: { cloudId: String(index) }, containerKey: `${org.id}:${index}`,
    webhookTokenHash: hash(tokens[index]!) })) })
  const app = Fastify()
  registerRawBodyJsonParser(app)
  registerBoardSourceWebhookRoutes(app, { prisma } as unknown as RouteDeps)
  const deliveryId = randomUUID()
  registerBoardSourceAdapter('jira', () => ({ auth: { apiKey: { form: { fields: [] },
    verify: async () => { throw new Error('unused') } } }, parseWebhook: () => ({ deliveryId, containerKey: null,
    externalIds: ['same-issue-id-in-every-site'] }) }) as unknown as BoardSourceAdapter)
  await app.ready()
  const keys: string[] = []
  t.after(async () => {
    await app.close()
    clearBoardSourceAdapters()
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: keys } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const send = async (token?: string) => {
    const key = `board-source-webhook:jira:${token ?? '-'}:${deliveryId}`
    keys.push(key)
    const response = await app.inject({ method: 'POST',
      url: `/api/board-sources/webhooks/jira${token ? `/${token}` : ''}`, payload: { issue: { id: 'same-issue-id-in-every-site' } } })
    assert.equal(response.statusCode, 202, response.body)
    return key
  }
  return { prisma, app, org, connection, epoch, epochData, ids, tokens, keys, send }
}

databaseTest('Jira token selects a source beyond the old first twenty and freezes its original epoch', async t => {
  const s = await fixture(t, 25)
  const key = await s.send(s.tokens[24])
  const read = () => s.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: key } })
  const first = await read()
  assert.deepEqual((first.payload as { sourceEpochs: unknown }).sourceEpochs, { [s.ids[24]!]: s.epoch.id })
  const next = await s.prisma.boardSourceAuthorityEpoch.create({ data: s.epochData })
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { currentAuthorityEpochId: next.id } })
  await s.send(s.tokens[24])
  assert.equal((await read()).id, first.id)
  assert.deepEqual((await read()).payload, first.payload, 'a retry never borrows the reconnect epoch')
  const invalid = await s.send(randomUUID())
  const discarded = await s.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: invalid } })
  assert.deepEqual((discarded.payload as { sourceEpochs: unknown }).sourceEpochs, {})
})

databaseTest('shared callbacks persist every source page once instead of dropping the tail', async t => {
  const s = await fixture(t, 105)
  const key = await s.send()
  // Other tests may own sources; assert this fixture's rows, never a global count.
  const jobs = await s.prisma.queueJob.findMany({ where: { OR: [
    { idempotencyKey: key }, { idempotencyKey: { startsWith: `${key}:after:` } },
  ] } })
  s.keys.push(...jobs.flatMap(job => job.idempotencyKey ? [job.idempotencyKey] : []))
  assert.ok(jobs.length >= 2)
  const captured = jobs.flatMap(job => Object.keys((job.payload as { sourceEpochs: Record<string, string> }).sourceEpochs))
  assert.equal(new Set(captured).size, captured.length)
  assert.ok(s.ids.every(id => captured.includes(id)))
  await s.send()
  const replayed = await s.prisma.queueJob.findMany({ where: { idempotencyKey: { in: s.keys } } })
  assert.deepEqual(replayed.map(job => job.id).sort(), jobs.map(job => job.id).sort())
})
