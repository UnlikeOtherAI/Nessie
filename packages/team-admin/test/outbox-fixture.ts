import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, OutboxPreparedMessage } from '@nessie/schemas'

import type { OutboxScope } from '../src/outbox/errors.js'
import { prepareOutboxItems } from '../src/outbox/prepare.js'
import type { OutboxAuthorityCapture } from '../src/outbox/schedule.js'

if (!process.env.DATABASE_URL) throw new Error('Outbox database tests require DATABASE_URL')

/**
 * One local organisation with two teams, an agent, a reviewer granted on an
 * SMS and an email channel, a teammate with no grant, and the database
 * cleaned up after. The UOA capture is the one seam replaced: what is under
 * test is the Outbox's own state, not sign-in.
 */
export const outboxFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Outbox ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Outbox', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Elsewhere', projectId: project.id } })
  const person = (name: string) => prisma.user.create({ data: { displayName: name,
    email: `${randomUUID()}@example.test` } })
  const reviewer = await person('Reviewer')
  const teammate = await person('Teammate')
  const requester = await person('Requester')
  const agent = await prisma.agent.create({ data: { name: 'Rush Sales', organizationId: organization.id } })
  const endpoint = (provider: 'email' | 'sms', teamId = team.id) => prisma.commsEndpoint.create({ data: {
    address: provider === 'sms' ? '+447700900100' : 'sales@example.test', externalAccountId: randomUUID(),
    label: provider === 'sms' ? 'Rush Brewery' : 'Sales mail', organizationId: organization.id, provider,
    status: 'active', teamId } })
  const sms = await endpoint('sms')
  const email = await endpoint('email')
  for (const channel of [sms, email]) {
    await prisma.commsEndpointGrant.create({ data: { endpointId: channel.id, grantedByUserId: reviewer.id,
      role: 'responder', userId: reviewer.id } })
  }
  const scope = (userId = reviewer.id, teamId = team.id): OutboxScope =>
    ({ organizationId: organization.id, teamId, userId })
  t.after(async () => {
    const items = await prisma.outboxItem.findMany({ where: { organizationId: organization.id }, select: { id: true } })
    if (items.length > 0) {
      await prisma.queueJob.deleteMany({ where: { OR: items.map((item) => ({
        idempotencyKey: { startsWith: `outbox-send:${item.id}` } })) } })
    }
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [reviewer.id, teammate.id, requester.id] } } })
    await prisma.$disconnect()
  })
  const capture: OutboxAuthorityCapture = async () =>
    ({ decision: { status: 'allowed' }, origin: { fixture: 'origin' } }) as Awaited<ReturnType<OutboxAuthorityCapture>>
  const actor = { fixture: 'actor' } as unknown as AuthorizedActionContext

  const message = (address: string, overrides: Partial<OutboxPreparedMessage> = {}): OutboxPreparedMessage => ({
    body: `Hi there — a guest ale for ${address}?`, reason: 'A free house with a guest line.',
    subject: 'A guest ale from up the road', to: { address, name: 'Sarah Mills' }, ...overrides,
  })

  /** The agent prepares on the given channel, in one transaction, as its tool does. */
  const prepare = (messages: OutboxPreparedMessage[], options: { channel?: 'email' | 'sms'; requestId?: string
    runId?: string | null; title?: string } = {}) => prisma.$transaction((tx) => prepareOutboxItems(tx, {
    agentId: agent.id, channel: options.channel ?? 'email',
    endpointId: (options.channel ?? 'email') === 'email' ? email.id : sms.id, messages, now: new Date(),
    organizationId: organization.id,
    request: options.requestId ? { id: options.requestId } : { title: options.title ?? 'Pubs within ten miles' },
    requestedByUserId: requester.id, runId: options.runId === undefined ? randomUUID() : options.runId,
    teamId: team.id, threadId: null,
  }))

  return { actor, agent, capture, email, message, organization, otherTeam, prepare, prisma, requester, reviewer,
    scope, sms, team, teammate }
}
