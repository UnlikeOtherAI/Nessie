import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, EntitySearchResponse } from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'
import { DEEPCRM_SEARCH_ADMISSION_CONFIRMED } from '../src/services/comms/crm-records/deepcrm-search-generator.js'

/**
 * `GET /api/v1/messaging/search` with agent mail, connected mail and DeepCRM wired
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, evals ML-U1, CL-U3).
 * Reed is a team agent in a public room of team A with one Inbox message and
 * one Spam twin; nobody has a connected mailbox.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the search offers mail by the Clients section and keeps DeepCRM out until CL-B3', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ada', 'Ben', 'Pam'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@entity-mail.test` } })))
  const [ada, ben, pam] = users as [typeof users[number], typeof users[number], typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `entity-mail-${suffix}` } })
  t.after(async () => {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: users.map((user) => ({ organizationId: org.id,
    userId: user.id, role: 'member' as const })) })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'A home' } })
  const team = await prisma.team.create({ data: { name: `A ${suffix}`, projectId: home.id } })
  await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: users.map((user) => ({ teamId: team.id, userId: user.id })) })
  const channel = (label: string, visibility: 'public' | 'private') => prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: home.id, label, slug: `${label}-${randomUUID()}`, visibility } })
  const reed = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id, name: 'Reed',
    visibility: 'team' } })
  await prisma.agentBinding.create({ data: { agentId: reed.id, channelId: (await channel('desk', 'public')).id } })
  const backing = await channel('reed-mail', 'private')
  const mailbox = await prisma.agentMailbox.create({ data: { organizationId: org.id, agentId: reed.id,
    teamId: team.id, channelId: backing.id, address: `${randomUUID()}@agent.test` } })
  const message = async (folder: string, body: string) => {
    const thread = await prisma.thread.create({ data: { channelId: backing.id } })
    const at = new Date('2026-12-01T09:00:00.000Z')
    const conversation = await prisma.emailConversation.create({ data: { organizationId: org.id,
      mailboxId: mailbox.id, subject: 'Delivery', threadId: thread.id, lastMessageAt: at } })
    return (await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: mailbox.id,
      conversationId: conversation.id, direction: 'inbound', rfcMessageId: `<${randomUUID()}@test>`,
      fromAddress: 'supplier@example.test', subject: 'Delivery', textBody: body, snippet: body, occurredAt: at,
      folder } })).id
  }
  const inbox = await message('inbox', 'The supplier promised delivery by Tuesday.')
  await message('spam', 'Delivery canaryspam')
  // Pam's Clients section is off for her alone.
  await prisma.teamSectionRule.create({ data: { teamId: team.id, subject: pam.id, section: 'comms', allowed: false } })

  let current: AuthorizedActionContext | null = null
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'entity-search-mail-route-test-secret',
    encryptionKeyRing: 'entity-search-mail-route-test-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: null,
  } as unknown as RouteDeps)
  t.after(() => app.close())
  const search = async (userId: string, kinds: string) => {
    current = {
      actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: org.id, projectId: null, teamId: team.id },
      actionContext: { requestId: randomUUID() },
    } as AuthorizedActionContext
    const response = await app.inject({ method: 'GET',
      url: `/api/v1/messaging/search?${new URLSearchParams({ query: 'delivery', kinds })}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: EntitySearchResponse }).data
  }
  const coverageOf = (result: EntitySearchResponse, kind: string) =>
    result.coverage.find((entry) => entry.kind === kind)

  const ben_ = await search(ben.id, 'mail_message,mail_thread,crm_record')
  assert.deepEqual(ben_.hits.map((hit) => hit.card.ref), [{ kind: 'mail_message', id: inbox }])
  assert.equal(ben_.hits[0]!.card.destination,
    `/admin/agents/${reed.id}/mailbox?conversation=${(await prisma.emailMessage.findUniqueOrThrow({
      where: { id: inbox } })).conversationId}&message=${inbox}`)
  assert.ok(!JSON.stringify(ben_).includes('canaryspam'))
  // The route sends no basis: stamping is a run's business, never a client's.
  assert.ok(!('basis' in ben_.hits[0]!))
  assert.deepEqual(coverageOf(ben_, 'mail_message'), { kind: 'mail_message', state: 'searched', more: false })
  assert.deepEqual(coverageOf(ben_, 'mail_thread'), { kind: 'mail_thread', state: 'not_connected' })
  assert.equal(DEEPCRM_SEARCH_ADMISSION_CONFIRMED, false)
  assert.deepEqual(coverageOf(ben_, 'crm_record'), { kind: 'crm_record', state: 'not_offered', reason: 'outside_search' })

  const pam_ = await search(pam.id, 'mail_message,mail_thread,crm_record')
  assert.deepEqual(pam_.hits, [])
  assert.deepEqual(coverageOf(pam_, 'mail_message'), { kind: 'mail_message', state: 'not_offered',
    reason: 'section_disabled' })
  assert.deepEqual(coverageOf(pam_, 'mail_thread'), { kind: 'mail_thread', state: 'not_offered',
    reason: 'section_disabled' })
  // The matched allow: Ada, beside Pam in the same team, reads the same mail.
  assert.deepEqual((await search(ada.id, 'mail_message')).hits.map((hit) => hit.card.ref.id), [inbox])
})
