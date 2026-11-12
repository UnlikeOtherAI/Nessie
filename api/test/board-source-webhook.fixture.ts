import { createHash, createHmac, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { registerBoardSourceAdaptersFromEnv, clearBoardSourceAdapters } from '@nessie/board-source-providers'
import { type BoardSourceProvider, resolveBoardSourceAdapter } from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import type { RouteDeps } from '../src/routes/types.js'

export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const encryptionSecret = 'webhook-admission-test-encryption'
export const publicApiUrl = 'https://webhook-fixture.example'
export const fixture = async (t: TestContext, count: number, provider: BoardSourceProvider = 'github') => {
  const prisma = new PrismaClient()
  const secret = randomUUID()
  registerBoardSourceAdaptersFromEnv({ NESSIE_BOARD_GITHUB_WEBHOOK_SECRET: secret,
    NESSIE_BOARD_LINEAR_WEBHOOK_SECRET: secret, NESSIE_BOARD_JIRA_CLIENT_ID: 'fixture',
    NESSIE_BOARD_JIRA_CLIENT_SECRET: 'fixture', NESSIE_BOARD_TRELLO_API_KEY: 'fixture',
    NESSIE_BOARD_TRELLO_API_SECRET: secret })
  const org = await prisma.organization.create({ data: { name: 'Webhook admission fixture' } })
  const user = await prisma.user.create({ data: {} })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Webhook admission' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local fixture' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: user.id, selectedTeamId: team.id, provider, externalAccountId: randomUUID() } })
  const epochData = { connectionId: connection.id, organizationId: org.id, teamId: team.id,
    ownerUserId: user.id, authorizerOrigin: captureActorAuthorityReference(actor),
    keyVersion: 'fixture', accessTokenCiphertext: 'never-decrypted-by-intake' }
  const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: epochData })
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  const tokens = Array.from({ length: count }, () => randomUUID())
  const ids = Array.from({ length: count }, () => randomUUID()).sort()
  // One provider container is unique within a project; shared callbacks span projects in the same team.
  const projectIds = [project.id, ...Array.from({ length: count - 1 }, () => randomUUID())]
  if (projectIds.length > 1) await prisma.project.createMany({ data: projectIds.slice(1).map((id, index) => ({
    id, organizationId: org.id, teamId: team.id, name: `Webhook target ${index + 2}`,
  })) })
  const containerKey = provider === 'github' ? `repo:${org.id}/repo` : org.id
  await prisma.boardSource.createMany({ data: ids.map((id, index) => ({ id, organizationId: org.id,
    projectId: projectIds[index]!, connectionId: connection.id, provider, name: 'Synthetic source', createdByUserId: user.id,
    container: {}, containerKey, webhookTokenHash: hash(tokens[index]!),
    webhookSecretCiphertext: ['github', 'linear'].includes(provider)
      ? sealSecret(encryptionSecret, secret, 'board-source.webhook') : null })) })
  const app = Fastify()
  registerRawBodyJsonParser(app)
  // Fault injection wraps real transactions; no fake SQL or fake rollback.
  let failInsert = 0
  let inserts = 0
  const routePrisma = new Proxy(prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property)
    return (callback: (tx: unknown) => Promise<unknown>, options: object) => target.$transaction(async tx => {
      return callback(new Proxy(tx, { get(client, member) {
        if (member !== '$executeRaw') return Reflect.get(client, member)
        return async (...args: Parameters<typeof tx.$executeRaw>) => {
          inserts += 1
          if (failInsert && inserts === failInsert) throw new Error('Injected queue insertion failure')
          return tx.$executeRaw(...args)
        }
      } }))
    }, options)
  } })
  registerBoardSourceWebhookRoutes(app, { prisma: routePrisma, encryptionKeyRing: encryptionSecret,
    config: { api: { publicUrl: publicApiUrl } } } as unknown as RouteDeps)
  await app.ready()
  let passed = false
  const keys = new Set<string>()
  t.after(async () => {
    await app.close()
    clearBoardSourceAdapters()
    // Keep failed fixtures and their receipts for diagnosis, never repair a test by deleting them.
    if (passed) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: [...keys] } } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } })
    } else t.diagnostic(`Retained webhook fixture organization ${org.id}`)
    await prisma.$disconnect()
  })
  const deliveryId = randomUUID()
  const rawBody = JSON.stringify(provider === 'github'
    ? { action: 'edited', issue: { number: 1 }, repository: { full_name: `${org.id}/repo` } }
    : provider === 'linear' ? { webhookId: deliveryId, webhookTimestamp: Date.now(), data: { id: 'issue', teamId: org.id } }
      : provider === 'trello' ? { action: { id: deliveryId, data: { board: { id: org.id }, card: { id: 'card' } } } }
        : { webhookEvent: 'jira:issue_updated', issue: { id: 'same-id-in-every-site' } })
  const headersFor = (body: string, token?: string, signingSecret = secret) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (provider === 'github') Object.assign(headers, { 'x-github-event': 'issues', 'x-github-delivery': deliveryId,
      'x-hub-signature-256': `sha256=${createHmac('sha256', signingSecret).update(body).digest('hex')}` })
    if (provider === 'linear') headers['linear-signature'] = createHmac('sha256', signingSecret).update(body).digest('hex')
    if (provider === 'trello') headers['x-trello-webhook'] = createHmac('sha1', signingSecret)
      .update(body + `${publicApiUrl}/api/board-sources/webhooks/trello/${token}`).digest('base64')
    return headers
  }
  const identityFor = (body: string, token?: string) => resolveBoardSourceAdapter(provider)
    .parseWebhook({ provider, rawBody: body, headers: headersFor(body, token), ...(token ? { token } : {}) }).deliveryId
      ?? `body:${hash(body)}`
  const keyFor = (body = rawBody, token?: string) =>
    `board-source-webhook:verified:${hash(JSON.stringify([provider, token ?? null, identityFor(body, token)]))}`
  const legacyKeyFor = (body = rawBody, token?: string) =>
    `board-source-webhook:${provider}:${token ?? '-'}:${identityFor(body, token)}`
  const read = async (body = rawBody, token?: string) => {
    const key = keyFor(body, token)
    const jobs = await prisma.queueJob.findMany({ where: { OR: [
      { idempotencyKey: key }, { idempotencyKey: { startsWith: `${key}:after:` } },
    ] }, orderBy: { idempotencyKey: 'asc' } })
    jobs.forEach(job => { if (job.idempotencyKey) keys.add(job.idempotencyKey) })
    return jobs
  }
  const send = (token?: string, body = rawBody, headers = headersFor(body, token)) => app.inject({ method: 'POST',
    url: `/api/board-sources/webhooks/${provider}${token ? `/${token}` : ''}`, headers, payload: body })
  return { prisma, app, org, connection, epoch, epochData, ids, tokens, keys, send, read, rawBody, secret,
    done: () => { passed = true }, keyFor, legacyKeyFor, headersFor,
    failAt: (at: number) => { inserts = 0; failInsert = at } }
}
