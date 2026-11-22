import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { ensureAgentMailbox, retireAgentMailbox } from '@nessie/team-admin'

import { runDatabaseTest } from './support.js'

/**
 * Mailbox creation against the real database.
 *
 * Every other suite seeds its channel and mailbox by hand, which is exactly how
 * a missing `slug` reached the browser: the service path hit
 * `channels_standard_slug_required` and every allocation 500'd, while the fixtures
 * that set a slug themselves stayed green. These tests drive the real service,
 * so the storage invariants it must satisfy are actually exercised — the slug,
 * the `agent_email` arm of the channel surface constraint, and the atomicity of
 * the mailbox + channel + thread + binding it creates.
 */

const seedOrg = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `mbx-create ${randomUUID()}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const agent = await prisma.agent.create({
    data: {
      name: 'Support',
      organizationId: org.id,
      projectId: project.id,
      role: 'assistant',
      teamId: team.id,
    },
  })
  const user = await prisma.user.create({ data: {
    displayName: 'Mailbox owner', email: `${randomUUID()}@test.local`,
  } })
  return { agentId: agent.id, organizationId: org.id, teamId: team.id, userId: user.id }
}

const cleanup = async (prisma: PrismaClient, organizationId: string) => {
  // The mailbox holds its channel with ON DELETE RESTRICT, so the pair comes
  // apart in order — which is itself the behaviour worth exercising.
  const mailboxes = await prisma.agentMailbox.findMany({
    select: { channelId: true, id: true },
    where: { organizationId },
  })
  for (const mailbox of mailboxes) {
    await prisma.agentMailbox.delete({ where: { id: mailbox.id } })
    await prisma.channel.delete({ where: { id: mailbox.channelId } }).catch(() => undefined)
  }
  await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
}

runDatabaseTest('allocating an address creates the mailbox, its channel and its thread', async () => {
  const prisma = new PrismaClient()
  const seed = await seedOrg(prisma)
  try {
    const mailbox = await ensureAgentMailbox(prisma, {
      agentId: seed.agentId,
      baseDomain: 'Nessie.Works',
      createdByUserId: seed.userId,
      organizationId: seed.organizationId,
      teamId: seed.teamId,
    })

    assert.equal(mailbox.address, `${mailbox.id}@agent.nessie.works`, 'the address is the mailbox id')
    assert.equal(mailbox.enabled, false)

    const channel = await prisma.channel.findUniqueOrThrow({
      select: { dmKey: true, slug: true, systemChannelType: true, type: true, visibility: true },
      where: { id: mailbox.channelId },
    })
    // Each of these is required by `channels_personal_assistant_surface_chk`'s
    // agent_email arm and by `channels_standard_slug_required`; a row that
    // reached the database has satisfied both.
    assert.equal(channel.systemChannelType, 'agent_email')
    assert.equal(channel.type, 'standard')
    assert.equal(channel.dmKey, null)
    assert.ok(channel.slug, 'a standard channel must carry a slug')

    const threads = await prisma.thread.count({ where: { channelId: mailbox.channelId } })
    assert.equal(threads, 1, 'the backing channel opens with its default thread')

    const bindings = await prisma.agentBinding.count({
      where: { agentId: seed.agentId, channelId: mailbox.channelId },
    })
    assert.equal(bindings, 1, 'the agent is bound to its own operations room')
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('concurrent reads of the same agent allocate one mailbox', async () => {
  const prisma = new PrismaClient()
  const seed = await seedOrg(prisma)
  try {
    const input = { agentId: seed.agentId, baseDomain: 'nessie.works', createdByUserId: seed.userId,
      organizationId: seed.organizationId, teamId: seed.teamId }
    const allocated = await Promise.all([1, 2, 3].map(() => ensureAgentMailbox(prisma, input)))
    assert.equal(new Set(allocated.map((mailbox) => mailbox.id)).size, 1)
    assert.equal(await prisma.agentMailbox.count({ where: { organizationId: seed.organizationId } }), 1)
    assert.equal(await prisma.channel.count({ where: { organizationId: seed.organizationId,
      systemChannelType: 'agent_email' } }), 1, 'and one operations room')
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a retired address is never handed out again', async () => {
  const prisma = new PrismaClient()
  const seed = await seedOrg(prisma)
  try {
    const input = { agentId: seed.agentId, baseDomain: 'nessie.works', createdByUserId: seed.userId,
      organizationId: seed.organizationId, teamId: seed.teamId }
    const mailbox = await ensureAgentMailbox(prisma, input)
    assert.equal(await retireAgentMailbox(prisma, { mailboxId: mailbox.id,
      organizationId: seed.organizationId, teamId: seed.teamId }), true)
    // A recycled address would inherit the previous holder's correspondents.
    const next = await ensureAgentMailbox(prisma, input)
    assert.notEqual(next.address, mailbox.address)
    assert.equal(await prisma.agentMailbox.count({ where: { address: mailbox.address } }), 1)
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})
