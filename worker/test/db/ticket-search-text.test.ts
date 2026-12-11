import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runTicketSearchTool } from '../../src/run/pa-tools/ticket-search.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/**
 * `ticket_search` reads text through the shared ticket matcher
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, tranche T1):
 * comments and custom field values are words of the ticket, in any language;
 * the Personal Assistant reaches the member's projects in the run's team, a
 * project agent only its own project; and the run's basis is stamped with
 * exactly the projects the answer came from.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ticket_search finds comment and field words, confined and stamped as before', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const requester = await prisma.user.create({ data: { displayName: 'Requester', email: `req-${suffix}@test.local` } })
  const org = await prisma.organization.create({ data: { name: `ticket-search-text-${suffix}` } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: requester.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: requester.id, role: 'member' } })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: home.id } })
  await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: requester.id } })
  const project = async (name: string, member: boolean) => {
    const created = await prisma.project.create({ data: { organizationId: org.id, teamId: team.id, name } })
    if (member) await prisma.projectMember.create({ data: { projectId: created.id, userId: requester.id } })
    return created.id
  }
  const work = await project('Work', true)
  const other = await project('Other', true)
  const secret = await project('Secret', false)
  const customer = await prisma.taskFieldDefinition.create({ data: { organizationId: org.id, projectId: work,
    name: 'Customer', type: 'text', position: 0 } })
  const ticket = async (projectId: string, title: string, comment?: string, fieldValues?: Record<string, unknown>) => {
    const created = await prisma.task.create({ data: { organizationId: org.id, projectId, title,
      ...(fieldValues ? { fieldValues } : {}) } })
    if (comment) {
      await prisma.taskComment.create({ data: { organizationId: org.id, taskId: created.id,
        authorUserId: requester.id, body: comment } })
    }
    return created.id
  }
  const inWork = await ticket(work, 'Quarterly export', 'Rounding drift whenever a voucher applies.')
  const inOther = await ticket(other, 'Other export', 'The voucher again, ngl totally borked.')
  await ticket(secret, 'Secret export', 'voucher voucher voucher in a project nobody shared')
  const czech = await ticket(work, 'Bakery', undefined, { [customer.id]: 'Pekárna Grünwald' })

  const agent = await prisma.agent.create({ data: { name: 'Builder', organizationId: org.id } })
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: team.id, projectId: work,
    label: 'Work room', slug: `room-${suffix}` } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
  const contextFor = (agentKind: 'shared' | 'personal') => ({
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: requester.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
    },
    agentId: agent.id,
    agentKind,
    channel: { id: room.id, organizationId: org.id, projectId: agentKind === 'shared' ? work : null },
    consumedSources: createConsumedSourceSink(),
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: randomUUID(), interactive: true, messageId: randomUUID(), threadId: randomUUID() },
    toolCallId: randomUUID(),
  }) as unknown as BuiltinToolRuntimeContext
  const found = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) =>
    [...(await runTicketSearchTool(context, input)).outputPreview.matchAll(/ticketId=([0-9a-f-]{36})/g)]
      .map((match) => match[1]).sort()
  const stamped = (context: BuiltinToolRuntimeContext) =>
    context.consumedSources!.list().map((scope) => scope.scopeId).sort()

  await t.test('the assistant finds comment words in every project the member can open, and stamps those', async () => {
    const assistant = contextFor('personal')
    assert.deepEqual(await found(assistant, { text: 'voucher' }), [inWork, inOther].sort())
    assert.deepEqual(stamped(assistant), [work, other].sort())
  })

  await t.test('a project agent stays in its own project, and is refused another one', async () => {
    const shared = contextFor('shared')
    assert.deepEqual(await found(shared, { text: 'voucher' }), [inWork])
    assert.deepEqual(stamped(shared), [work])
    await assert.rejects(runTicketSearchTool(shared, { text: 'voucher', projectId: other }),
      /only search tickets in its own project/)
  })

  await t.test('a field value in Czech, a slang word and filters with text', async () => {
    const assistant = contextFor('personal')
    assert.deepEqual(await found(assistant, { text: 'pekárna' }), [czech])
    assert.deepEqual(await found(assistant, { text: 'borked' }), [inOther])
    assert.deepEqual(await found(assistant, { text: 'voucher', projectId: work }), [inWork])
    assert.deepEqual(await found(assistant, { text: 'vouchr' }), [], 'a misspelling is the shared search’s, by meaning')
    assert.match((await runTicketSearchTool(assistant, { text: 'nothingmatcheshere' })).outputPreview,
      /No tickets matched\./)
  })
})
