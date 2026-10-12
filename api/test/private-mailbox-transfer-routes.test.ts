import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerPrivateMailboxTransferRoutes } from '../src/routes/private-mailbox-transfer.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const userId = '22222222-2222-4222-8222-222222222222'
const teamId = '33333333-3333-4333-8333-333333333333'
const mailboxId = '44444444-4444-4444-8444-444444444444'
const recipientUserId = '55555555-5555-4555-8555-555555555555'

const fixture = (input: { own?: boolean; role?: string; actorType?: 'user' | 'agent' } = {}) => {
  const actor: AuthorizedActionContext = {
    actor: { actorId: userId, actorType: input.actorType ?? 'user', roles: [input.role ?? 'member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'private-mailbox-transfer-route' },
  }
  const reads: unknown[] = []
  const app = Fastify()
  registerPrivateMailboxTransferRoutes(app, {
    prisma: { mailboxConnection: { findFirst: async (args: unknown) => {
      reads.push(args)
      return input.own ? { id: mailboxId, organizationId, ownerUserId: userId, teamId: null,
        ownershipRevision: 0 } : null
    } } } as unknown as PrismaClient,
    requireActorContext: () => actor, isJsonContentType: () => true,
    parseHeaderValue: (value: string | undefined) => value,
    allowedCorsOrigins: new Set(['https://app.example.test']), config: { mode: 'local' },
  } as unknown as RouteDeps)
  return { app, reads }
}

for (const role of ['member', 'admin', 'owner']) test(`a ${role} cannot enumerate or transfer someone else's private mailbox`, async () => {
  const f = fixture({ role })
  try {
    const recipients = await f.app.inject({ method: 'GET', url: `/api/mailbox-connections/${mailboxId}/transfer-recipients` })
    assert.equal(recipients.statusCode, 404)
    const transfer = await f.app.inject({ method: 'POST', url: `/api/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://app.example.test' }, payload: { recipientUserId } })
    assert.equal(transfer.statusCode, 404)
    assert.deepEqual(f.reads, Array(2).fill({ where: {
      id: mailboxId, organizationId, ownerUserId: userId, teamId: null,
    } }))
  } finally { await f.app.close() }
})

test('agent actors and untrusted origins never reach private transfer admission', async () => {
  const agent = fixture({ own: true, actorType: 'agent' })
  const human = fixture({ own: true })
  try {
    const blocked = await agent.app.inject({ method: 'POST', url: `/api/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://app.example.test' }, payload: { recipientUserId } })
    assert.equal(blocked.statusCode, 403)
    const csrf = await human.app.inject({ method: 'POST', url: `/api/mailbox-connections/${mailboxId}/transfer`,
      headers: { origin: 'https://attacker.example' }, payload: { recipientUserId } })
    assert.equal(csrf.statusCode, 403)
    assert.equal(agent.reads.length + human.reads.length, 0)
  } finally { await agent.app.close(); await human.app.close() }
})

test('transfer takes only a selected human id, never team overrides, emails or acceptance states', async () => {
  const f = fixture({ own: true })
  try {
    for (const payload of [{ recipientUserId, teamId }, { email: 'jakub@example.test' },
      { recipientUserId, accepted: true }]) {
      const response = await f.app.inject({ method: 'POST', url: `/api/mailbox-connections/${mailboxId}/transfer`,
        headers: { origin: 'https://app.example.test' }, payload })
      assert.equal(response.statusCode, 400)
    }
    assert.equal(f.reads.length, 0)
  } finally { await f.app.close() }
})
