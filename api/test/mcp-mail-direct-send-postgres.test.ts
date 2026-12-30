import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { UndeliverableRecipientError, type ConnectedMailSendDeps } from '@nessie/team-admin'

import { createMailComposeActions } from '../src/mcp/mail-runtime-compose.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A program that sends straight from Gmail or Outlook
 * (docs/standards/connected-mailboxes/mcp.md): the provider keeps a draft in
 * between, and none of that may show when the call is repeated or refused.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip
const SECRET = 'mcp-direct-send-secret'

const SOURCES = {
  gmail: { provider: 'google', scopes: ['https://www.googleapis.com/auth/gmail.compose'] },
  microsoft: { provider: 'microsoft', scopes: ['Mail.ReadWrite', 'Mail.Send'] },
} as const
type Source = keyof typeof SOURCES

/** Gmail and Graph as far as writing a plain draft and reading it back goes. */
const answer = (url: string, method: string, draftId: string): { status: number; body: unknown } => {
  if (url.includes('graph.microsoft.com')) {
    if (url.includes('/attachments')) return { status: 200, body: { value: [] } }
    return { status: method === 'POST' ? 201 : 200, body: { id: draftId, isDraft: true, conversationId: 'thread-1',
      subject: 'Quote', body: { contentType: 'text', content: 'Hello' },
      toRecipients: [{ emailAddress: { address: 'ada@example.org' } }], ccRecipients: [], bccRecipients: [] } }
  }
  return { status: 200, body: { id: draftId, message: { id: 'message-1', threadId: 'thread-1', payload: {
    headers: [{ name: 'To', value: 'ada@example.org' }, { name: 'Subject', value: 'Quote' }],
    mimeType: 'text/plain', body: { data: Buffer.from('Hello').toString('base64url') } } } } }
}

const withAccount = async (source: Source, work: (context: Awaited<ReturnType<typeof connect>>) => Promise<void>) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mcp-direct-send-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Sender', email: `${randomUUID()}@example.test` } })
  try {
    await work(await connect(prisma, source, organization.id, user.id))
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
}

const connect = async (prisma: PrismaClient, source: Source, organizationId: string, userId: string) => {
  const { provider, scopes } = SOURCES[source]
  const project = await prisma.project.create({ data: { name: 'Mail', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Mail team', projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId, role: 'member', userId } })
  await prisma.projectMember.create({ data: { projectId: project.id, role: 'member', userId } })
  await prisma.teamMember.create({ data: { role: 'member', teamId: team.id, userId } })
  const { id: accountId } = await prisma.commsConnection.create({ data: {
    organizationId, teamId: team.id, ownerUserId: userId, provider, externalTenantId: 'example.org',
    externalUserId: 'office@example.org', status: 'active', grantedScopes: [...scopes],
    credential: { create: { accessTokenCiphertext: sealSecret(SECRET, 'access-token', AT_REST_SECRET_PURPOSE.commsCredential),
      scopeHash: 'scopes', expiresAt: new Date('2999-01-01T00:00:00.000Z') } },
  } })
  const missing = Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
  const drafts: string[] = []
  const serviceDeps = {
    encryptionSecret: SECRET,
    signaturePersonName: async () => 'Sender',
    recipientDomainDns: {
      resolveMx: async (domain: string) => {
        if (domain === 'example.org') return [{ exchange: 'mx.example.org', priority: 10 }]
        throw missing
      },
      resolve4: async () => { throw missing },
      resolve6: async () => { throw missing },
    },
    fetchImpl: async (url: string, init?: { method?: string }) => {
      const method = init?.method ?? 'GET'
      if (method === 'POST') drafts.push(url)
      const { status, body } = answer(String(url), method, `draft-${drafts.length}`)
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    },
  } as unknown as ConnectedMailSendDeps
  const context = AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, projectId: project.id, teamId: team.id },
  })
  const actions = createMailComposeActions({ prisma } as RouteDeps, context,
    { organizationId, teamId: team.id, userId }, () => serviceDeps, async path => `https://nessie.example${path}`)
  const account = { accountId, address: 'office@example.org', grantId: 'grant', label: 'Office', scope: 'personal' as const,
    source, canCompose: true, canSend: true }
  const rows = (source === 'gmail' ? prisma.gmailDraftAction : prisma.microsoftDraftAction) as PrismaClient['gmailDraftAction']
  const send = (idempotencyKey: string, over: { to?: string[]; body?: string } = {}) => actions.send(account,
    { to: ['ada@example.org'], subject: 'Quote', body: 'Hello', format: 'plain', idempotencyKey, ...over },
    new AbortController().signal)
  return { actions, account, drafts, rows, send, accountId }
}

for (const source of ['gmail', 'microsoft'] as const) {
  dbTest(`${source}: the same key answers with the email it already names, and never sends it twice`, async () => {
    await withAccount(source, async ({ actions, account, accountId, drafts, rows, send }) => {
      const key = randomUUID()
      const first = await send(key)
      assert.equal(first.status, 'held')
      const again = await send(key)
      assert.deepEqual(again, first, 'a program that lost the first answer gets it again')
      assert.equal(drafts.length, 1)
      await assert.rejects(send(key, { body: 'Other words' }), (error: { code?: string }) => error.code === 'DRAFT_CHANGED')

      const id = first.actionId
      await rows.update({ where: { id }, data: { state: 'dispatching', claimedAt: new Date(), sendAfter: null } })
      assert.deepEqual(await send(key), { status: 'dispatching', actionId: id })
      await rows.update({ where: { id }, data: { state: 'sent', claimedAt: null, sentAt: new Date() } })
      assert.deepEqual(await send(key), { status: 'sent', actionId: id })

      const other = randomUUID()
      const held = await send(other)
      await actions.undoSend(account, held.actionId)
      assert.deepEqual(await send(other), { status: 'cancelled', actionId: held.actionId },
        'a repeated call never sends what the person undid')
      assert.equal(await rows.count({ where: { connectionId: accountId } }), 2)
      assert.equal(drafts.length, 2)
    })
  })

  dbTest(`${source}: an email its provider did not take is sent again under its own key`, async () => {
    await withAccount(source, async ({ drafts, rows, send }) => {
      const key = randomUUID()
      const { actionId } = await send(key)
      await rows.update({ where: { id: actionId },
        data: { state: 'draft', sendAfter: null, failureReason: 'server_unreachable', failedAt: new Date() } })
      assert.deepEqual([(await send(key)).status, drafts.length], ['held', 1])
    })
  })

  dbTest(`${source}: a mistyped domain is refused before the provider keeps a draft`, async () => {
    await withAccount(source, async ({ accountId, drafts, rows, send }) => {
      const key = randomUUID()
      await assert.rejects(send(key, { to: ['ada@exmaple.org'] }), (error: unknown) =>
        error instanceof UndeliverableRecipientError && error.domains[0]?.domain === 'exmaple.org')
      assert.deepEqual([drafts.length, await rows.count({ where: { connectionId: accountId } })], [0, 0])
      assert.equal((await send(key)).status, 'held', 'the corrected email may keep its key')
    })
  })
}
