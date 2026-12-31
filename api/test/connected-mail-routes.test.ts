import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerConnectedMailRoutes } from '../src/routes/connected-mail.js'
import { loadMailSendFiles } from '../src/services/mail-send-files.js'
import type { RouteDeps } from '../src/routes/types.js'

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'

const context = (actorType: 'agent' | 'user' = 'user'): AuthorizedActionContext => ({
  actor: { actorId: USER_ID, actorType, roles: ['member'] },
  actionContext: { requestId: 'connected-mail-route-test' },
  tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
})

test('mail files use the selected-team source ACL before opening any selected bytes', async () => {
  const own = { id: 'owned', organizationId: ORGANIZATION_ID, uploaderId: USER_ID,
    filename: 'export.pdf', mime: 'application/pdf', sizeBytes: 3n }
  const otherTeam = { ...own, id: 'other-team', messageId: 'private-message' }
  let rows = [own, otherTeam]
  let uploadTeam = TEAM_ID
  const opened: string[] = []
  let messageQuery: unknown
  const deps = {
    prisma: {
      attachment: { findMany: async () => rows },
      storageUsageEvent: { findFirst: async ({ where }: { where: { teamId: string } }) =>
        where.teamId === uploadTeam ? { id: 'receipt' } : null },
      smsDocument: { findFirst: async () => null },
      toolImageAttachment: { findUnique: async () => null },
      dashboardDataset: { findMany: async () => [] },
      dashboardSourceMaterial: { findMany: async () => [] },
      knowledgePageVersion: { findFirst: async () => null },
      commsStream: { findUnique: async () => null },
      message: { findFirst: async (query: unknown) => { messageQuery = query; return null } },
    },
    fileService: { openStream: async (id: string) => {
      opened.push(id)
      return { stream: Readable.from(Buffer.from([0, 255, 1])) }
    } },
  } as unknown as RouteDeps
  await assert.rejects(loadMailSendFiles(deps, context(), ['owned', 'other-team']), /ATTACHMENTS_UNAVAILABLE/)
  assert.deepEqual(opened, [], 'a denied selection opened another selected file')
  assert.ok(JSON.stringify(messageQuery).includes(TEAM_ID), 'source admission omitted the selected team')
  rows = [own]
  const files = await loadMailSendFiles(deps, context(), ['owned'])
  assert.deepEqual(files[0]?.bytes, Buffer.from([0, 255, 1]))
  assert.equal(files[0]?.filename, 'export.pdf')
  uploadTeam = ACCOUNT_ID
  await assert.rejects(loadMailSendFiles(deps, context(), ['owned']), /ATTACHMENTS_UNAVAILABLE/)
  assert.deepEqual(opened, ['owned'])
})

const makeApp = (input: {
  actorType?: 'agent'
  | 'user'
  authenticated?: boolean
  mailboxFindFirst?: () => unknown
  sendActionFindFirst?: () => unknown
} = {}) => {
  const seen = { comms: [] as unknown[], mailboxes: [] as unknown[] }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: TEAM_ID }) },
    commsConnection: {
      findMany: async (args: unknown) => {
        seen.comms.push(args)
        return [{
          disabledCapabilities: [], externalUserId: 'person@example.test', grantedScopes: [
            'https://www.googleapis.com/auth/gmail.readonly',
          ], id: ACCOUNT_ID, status: 'active',
        }]
      },
    },
    mailboxConnection: {
      findMany: async (args: unknown) => {
        seen.mailboxes.push(args)
        return []
      },
      findFirst: async () => input.mailboxFindFirst?.() ?? null,
    },
    mailboxSendAction: { findFirst: async () => input.sendActionFindFirst?.() ?? null },
  } as unknown as PrismaClient
  const app = Fastify()
  registerConnectedMailRoutes(app, {
    allowedCorsOrigins: new Set(),
    authSecret: 'test-secret',
    config: { mode: 'local' },
    isJsonContentType: (request: { headers: Record<string, string | undefined> }) =>
      /^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? ''),
    parseHeaderValue: (value: string | string[] | undefined) =>
      typeof value === 'string' ? value.trim() || undefined : undefined,
    prisma,
    requireActorContext: (
      _request: unknown,
      reply: { code: (status: number) => { send: (body: unknown) => void } },
    ) => {
      if (input.authenticated === false) {
        reply.code(401).send({ error: { code: 'UNAUTHORIZED' } })
        return null
      }
      return context(input.actorType)
    },
    requireUserActor: (
      value: AuthorizedActionContext,
      reply: { code: (status: number) => { send: (body: unknown) => void } },
    ) => {
      if (value.actor.actorType === 'user') return true
      reply.code(403).send({ error: { code: 'FORBIDDEN' } })
      return false
    },
  } as never)
  return { app, seen }
}

test('mail accounts are user-only, private no-store, and tenant-scoped', async () => {
  const { app, seen } = makeApp()
  await app.ready()
  try {
    const response = await app.inject({ method: 'GET', url: '/api/v1/comms/mail/accounts' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.equal(response.json().data[0].id, ACCOUNT_ID)
    assert.deepEqual(seen.comms[0], {
      select: {
        disabledCapabilities: true, externalUserId: true, grantedScopes: true, id: true, status: true,
      },
      where: {
        organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, provider: 'google', status: { not: 'disconnected' },
        // Only the Google accounts connected in the selected team.
        teamId: TEAM_ID,
      },
    })
    const mailboxWhere = (seen.mailboxes[0] as { where: unknown }).where
    assert.match(JSON.stringify(mailboxWhere), new RegExp(ORGANIZATION_ID))
    assert.match(JSON.stringify(mailboxWhere), new RegExp(USER_ID))
  } finally {
    await app.close()
  }
})

test('mail routes require an authenticated human actor', async () => {
  const unauthenticated = makeApp({ authenticated: false })
  const agent = makeApp({ actorType: 'agent' })
  await Promise.all([unauthenticated.app.ready(), agent.app.ready()])
  try {
    assert.equal((await unauthenticated.app.inject({ method: 'GET', url: '/api/v1/comms/mail/accounts' })).statusCode, 401)
    assert.equal((await agent.app.inject({ method: 'GET', url: '/api/v1/comms/mail/accounts' })).statusCode, 403)
  } finally {
    await Promise.all([unauthenticated.app.close(), agent.app.close()])
  }
})

test('thread routes refuse invalid params and query before provider work', async () => {
  const { app } = makeApp()
  await app.ready()
  try {
    const source = await app.inject({ method: 'GET', url: `/api/v1/comms/mail/accounts/nope/${ACCOUNT_ID}/threads` })
    assert.equal(source.statusCode, 400)
    const query = await app.inject({ method: 'GET', url: `/api/v1/comms/mail/accounts/gmail/${ACCOUNT_ID}/threads?pageSize=101` })
    assert.equal(query.statusCode, 400)
  } finally {
    await app.close()
  }
})

test('mail mutations require an allowed origin, JSON and a non-empty body', async () => {
  const { app } = makeApp()
  await app.ready()
  try {
    const url = `/api/v1/comms/mail/accounts/gmail/${ACCOUNT_ID}/drafts`
    const headers = { origin: 'http://localhost:5455', 'content-type': 'application/json' }
    const noOrigin = await app.inject({ method: 'POST', url, payload: { to: ['a@example.test'] } })
    assert.equal(noOrigin.statusCode, 403)
    const form = await app.inject({
      method: 'POST',
      url,
      headers: { origin: headers.origin, 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'to=a%40example.test',
    })
    assert.equal(form.statusCode, 415)
    const empty = await app.inject({ method: 'POST', url, headers, payload: {} })
    assert.equal(empty.statusCode, 400)
    const foreign = await app.inject({ method: 'POST', url, headers: { ...headers, origin: 'https://evil.example' }, payload: { to: ['a@example.test'] } })
    assert.equal(foreign.statusCode, 403)
  } finally {
    await app.close()
  }
})

test('mail contracts refuse supplied From and unknown fields before a send or draft', async () => {
  const { app } = makeApp()
  await app.ready()
  try {
    const headers = { origin: 'http://localhost:5455', 'content-type': 'application/json' }
    // Every field the schema requires is present, so a 400 can only come from
    // `from` itself. Without the idempotency key this assertion passed against
    // a payload that carried no From at all, proving nothing.
    const valid = {
      body: 'Hello',
      idempotencyKey: '55555555-5555-4555-8555-555555555555',
      subject: 'Hi',
      to: ['recipient@example.test'],
    }
    const spoofed = { ...valid, from: 'spoof@example.test' }

    for (const url of [
      `/api/v1/comms/mail/accounts/gmail/${ACCOUNT_ID}/drafts`,
      `/api/v1/comms/mail/accounts/mailbox/${ACCOUNT_ID}/send`,
    ]) {
      const refused = await app.inject({ method: 'POST', url, headers, payload: spoofed })
      assert.equal(refused.statusCode, 400, `${url} accepted a client-supplied From`)
      assert.equal(refused.json().error.code, 'VALIDATION_ERROR')
      // The identical payload without From clears schema validation and is
      // refused later, by the service, for a different reason. That difference
      // is what attributes the refusal above to From rather than to a missing
      // required field — which is all the previous version of this test proved.
      const accepted = await app.inject({ method: 'POST', url, headers, payload: valid })
      assert.notEqual(
        accepted.json().error?.code, 'VALIDATION_ERROR',
        `${url} rejected a well-formed payload as invalid`,
      )
    }
  } finally {
    await app.close()
  }
})

test('SMTP action status is user-entitled and explicitly private no-store', async () => {
  const actionId = '44444444-4444-4444-8444-444444444444'
  const { app } = makeApp({
    mailboxFindFirst: () => ({ id: ACCOUNT_ID, status: 'active' }),
    sendActionFindFirst: () => ({ id: actionId, state: 'sent', sendAfter: null,
      sentAt: new Date('2026-12-30T10:00:15.000Z'), failureReason: null, failureDetail: null,
      followUpAt: new Date('2026-12-30T11:00:15.000Z'), followedUpAt: new Date('2026-12-30T10:15:15.000Z'),
      bounces: [{ address: 'gone@example.org', reason: 'address_not_found', detail: null,
        reportedAt: '2026-12-30T10:01:00.000Z' }] }),
  })
  await app.ready()
  try {
    const response = await app.inject({
      method: 'GET', url: `/api/v1/comms/mail/accounts/mailbox/${ACCOUNT_ID}/send-actions/${actionId}`,
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    const { delivery, id, state, source } = response.json().data
    assert.deepEqual({ id, state, source }, { id: actionId, state: 'sent', source: 'mailbox' })
    assert.deepEqual([delivery.state, delivery.final, delivery.bounces[0].address, delivery.bounces[0].reason],
      ['bounced', false, 'gone@example.org', 'address_not_found'])
    assert.equal(delivery.watchedUntil, '2027-01-05T10:00:15.000Z')
    assert.equal((await app.inject({
      method: 'GET', url: `/api/v1/comms/mail/accounts/gmail/${ACCOUNT_ID}/send-actions/${actionId}`,
    })).statusCode, 409)
  } finally {
    await app.close()
  }
})

test('agent reads cannot invoke the human provider mark-read endpoint', async () => {
  const { app } = makeApp({ actorType: 'agent' })
  const response = await app.inject({ method: 'POST',
    url: `/api/v1/comms/mail/accounts/gmail/${ACCOUNT_ID}/threads/thread/read`, payload: { messageIds: ['message'] } })
  assert.equal(response.statusCode, 403)
  await app.close()
})
test('received files require a human, current account access and a valid attachment index', async () => {
  const url = `/api/v1/comms/mail/accounts/mailbox/${ACCOUNT_ID}/threads/thread-1/messages/1/attachments/0`
  for (const input of [{ authenticated: false }, { actorType: 'agent' as const }, {}]) {
    const { app } = makeApp(input)
    try {
      const reply = await app.inject({ method: 'GET', url })
      assert.equal(reply.statusCode, input.authenticated === false ? 401 : input.actorType === 'agent' ? 403 : 404)
      if (reply.statusCode === 404) assert.equal(reply.headers['cache-control'], 'private, no-store')
    } finally { await app.close() }
  }
  const { app } = makeApp()
  try {
    assert.equal((await app.inject({ method: 'GET', url: url.slice(0, -1) + '-1' })).statusCode, 400)
  } finally { await app.close() }
})

test('a mail directory hint reads precisely the requested account under the existing owner/team predicate', async () => {
  const { app, seen } = makeApp()
  try {
    const response = await app.inject({ method: 'GET', url: `/api/v1/comms/mail/accounts/mailbox/${ACCOUNT_ID}` })
    // The fixture has no readable accounts. A hint cannot grant one.
    assert.equal(response.statusCode, 404)
    assert.equal(seen.comms.length, 0, 'a mailbox hint must not read the Google collection')
    assert.equal(seen.mailboxes.length, 1)
    const query = seen.mailboxes[0] as { where: Record<string, unknown> }
    assert.equal(query.where.id, ACCOUNT_ID)
    assert.equal(query.where.organizationId, ORGANIZATION_ID)
    assert.ok(JSON.stringify(query.where.OR).includes(USER_ID))
    assert.ok(JSON.stringify(query.where.OR).includes(TEAM_ID))
  } finally { await app.close() }
})
