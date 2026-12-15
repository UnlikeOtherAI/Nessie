import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { buildViewerThreadWhere } from '../src/agent-conversation-access.js'
import { buildDisclosureReadableThreadWhere } from '../src/agent-record.js'
import { ensureAgentMailbox, loadAgentMailbox, updateAgentMailbox } from '../src/agent-mailbox.js'
import { addMailboxSender, allowMailboxCorrespondents, listMailboxSenders, matchMailboxSender,
  removeMailboxSender } from '../src/agent-mailbox-senders.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const ADDRESS = /^([0-9a-f-]{36})@agent\.nessie\.works$/

dbTest('every agent mailbox is its own id under the agent subdomain, once per person and team, starting off', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-identity-${randomUUID()}` } })
  const users = await Promise.all([0, 1].map(async () => prisma.user.create({ data: {
    email: `${randomUUID()}@test.local`, displayName: 'Test principal',
  } })))
  try {
    const teams = await Promise.all([0, 1].map(async (index) => {
      const project = await prisma.project.create({ data: { name: `Team ${index}`, organizationId: org.id } })
      const team = await prisma.team.create({ data: { name: `Team ${index}`, projectId: project.id } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return team
    }))
    for (const user of users) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
      await prisma.teamMember.createMany({ data: teams.map((team) => ({ teamId: team.id, userId: user.id })) })
    }
    const agent = await prisma.agent.create({ data: { name: 'Personal Assistant', role: 'assistant',
      organizationId: org.id, agentKind: 'personal_assistant', systemManaged: true,
      surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    const ensure = (user: number, team: number) => ensureAgentMailbox(prisma, {
      agentId: agent.id, organizationId: org.id, teamId: teams[team].id, baseDomain: 'Nessie.Works',
      createdByUserId: users[user].id, principalUserId: users[user].id,
    })
    const [first, again, other] = await Promise.all([ensure(0, 0), ensure(0, 0), ensure(1, 0)])
    assert.equal(again.id, first.id, 'concurrent reads allocate one mailbox')
    assert.notEqual(other.id, first.id, 'each person has their own Personal Assistant mailbox')
    for (const mailbox of [first, other]) assert.equal(ADDRESS.exec(mailbox.address)?.[1], mailbox.id)
    assert.equal(await prisma.agentMailbox.count({ where: { agentId: agent.id, teamId: teams[0].id } }), 2)
    const otherTeam = await ensure(0, 1)
    assert.notEqual(otherTeam.id, first.id, 'a mailbox belongs to one team')
    assert.equal(await loadAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id,
      teamId: teams[0].id, principalUserId: randomUUID() }), null)
    const reader = { organizationId: org.id, teamId: teams[0].id, userId: users[0].id, mailboxId: first.id }
    assert.equal(await canReadAgentMailbox(prisma, reader), true)
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, userId: users[1].id }), false,
      'an organisation owner cannot read another person’s PA mailbox')
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, teamId: teams[1].id }), false,
      'the same person cannot read a mailbox through another selected team')
    assert.equal(first.enabled, false, 'a new address receives nothing until someone turns receiving on')
    assert.equal(first.canSend, false)
    assert.equal(first.sendPolicy, 'approval')
    await assert.rejects(updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: true }), /receiving/)
    const renewedOrigin = { userId: users[0].id, consentId: randomUUID() }
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: true, canSend: true, inferenceOrigin: renewedOrigin,
      incomingInstructions: '  Sentry alerts: open a ticket.  ' })
    const renewed = await prisma.agentMailbox.findUniqueOrThrow({
      where: { id: first.id }, select: { inferenceOrigin: true, incomingInstructions: true } })
    assert.deepEqual(renewed.inferenceOrigin, renewedOrigin)
    assert.equal(renewed.incomingInstructions, 'Sentry alerts: open a ticket.')
    const operationsThread = await prisma.thread.create({ data: { channelId: first.channelId } })
    const conversation = await prisma.emailConversation.create({ data: {
      organizationId: org.id, mailboxId: first.id, subject: 'Queued send',
      threadId: operationsThread.id, lastMessageAt: new Date(),
    } })
    const queued = await prisma.emailMessage.create({ data: {
      organizationId: org.id, mailboxId: first.id, conversationId: conversation.id,
      direction: 'outbound', deliveryState: 'queued', rfcMessageId: randomUUID(),
      fromAddress: first.address, subject: 'Queued send', textBody: 'Body', snippet: 'Body', occurredAt: new Date(),
    } })
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: false })
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: true, inferenceOrigin: renewedOrigin })
    assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })).deliveryState,
      'cancelled', 'off then on cannot resurrect an older queued send')
    const paused = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: false })
    assert.equal(paused?.canSend, false)
    assert.equal(paused?.address, first.address)
    const resumed = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: true })
    assert.equal(resumed?.id, first.id)
    assert.equal(resumed?.canSend, false)
    assert.equal(resumed?.address, first.address, 'turning receiving off and on keeps the address')
    assert.equal((await ensure(0, 0)).id, first.id)
    const normalHomeThread = await prisma.thread.findFirstOrThrow({ where: { channelId: first.channelId,
      emailConversation: { is: null } } })
    assert.equal(await prisma.thread.count({ where: { id: normalHomeThread.id,
      ...buildViewerThreadWhere(users[0].id, org.id, teams[0].id) } }), 1,
    'the PA mailbox in its home cannot hide the person’s ordinary PA conversation')
    const privateAgent = await prisma.agent.create({ data: { name: 'Private Scout', organizationId: org.id,
      teamId: teams[0].id, ownerUserId: users[0].id, visibility: 'private' } })
    const privateMailbox = await ensureAgentMailbox(prisma, { agentId: privateAgent.id, organizationId: org.id,
      teamId: teams[0].id, createdByUserId: users[0].id, principalUserId: users[0].id, baseDomain: 'nessie.works' })
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, mailboxId: privateMailbox.id }), true)
    assert.equal(await canReadAgentMailbox(prisma, {
      ...reader, mailboxId: privateMailbox.id, userId: users[1].id,
    }), false)
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: org.id, userId: users[0].id,
    } }, data: { deactivatedAt: new Date() } })
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, mailboxId: privateMailbox.id }), false,
      'membership revocation closes personal mail reads')
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((row) => row.id) } } })
    await prisma.$disconnect()
  }
})

dbTest('sender lists hold exact addresses or domains, one list per rule, and approved recipients may answer', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-senders-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Senders', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 'Senders', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const agent = await prisma.agent.create({ data: { name: 'Triage', organizationId: org.id, teamId: team.id,
      ownerUserId: user.id } })
    const mailbox = await ensureAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id, teamId: team.id,
      createdByUserId: user.id, baseDomain: 'nessie.works' })
    assert.equal(await prisma.channelMember.count({ where: { channelId: mailbox.channelId } }), 0,
      'an allocated address puts nobody in its room')
    await updateAgentMailbox(prisma, { mailboxId: mailbox.id, organizationId: org.id, teamId: team.id,
      enabled: true, actorUserId: user.id })
    assert.equal(await prisma.channelMember.count({ where: { channelId: mailbox.channelId, userId: user.id } }), 1,
      'the person who turns receiving on joins the mailbox room')
    assert.equal(await addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'allowed', rule: '@Sentry.io' }), '@sentry.io')
    await addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'blocked', rule: 'spam@example.com' })
    await assert.rejects(addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'allowed', rule: 'not an address' }))
    assert.deepEqual(await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender: 'alerts@md.sentry.io' }),
      { allowed: true, blocked: false })
    assert.deepEqual(await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender: 'spam@example.com' }),
      { allowed: false, blocked: true })
    await addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'allowed', rule: 'spam@example.com' })
    assert.deepEqual(await listMailboxSenders(prisma, mailbox.id),
      { allowed: ['@sentry.io', 'spam@example.com'], blocked: [] }, 'moving a rule takes it off the other list')
    await addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'blocked', rule: 'noisy@example.com' })
    await prisma.$transaction((tx) => allowMailboxCorrespondents(tx, { mailboxId: mailbox.id,
      recipients: ['Partner@Example.org', 'noisy@example.com', 'partner@example.org'] }))
    assert.deepEqual(await listMailboxSenders(prisma, mailbox.id), {
      allowed: ['@sentry.io', 'partner@example.org', 'spam@example.com'], blocked: ['noisy@example.com'],
    }, 'an approved send allows its recipients, never a blocked one')
    await removeMailboxSender(prisma, { mailboxId: mailbox.id, list: 'allowed', rule: 'noisy@example.com' })
    assert.deepEqual(await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender: 'noisy@example.com' }),
      { allowed: false, blocked: true }, 'a stale remove cannot undo a block')
    await addMailboxSender(prisma, { mailboxId: mailbox.id, list: 'blocked', rule: 'alerts@sentry.io' })
    assert.deepEqual(await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender: 'alerts@sentry.io' }),
      { allowed: true, blocked: true }, 'the exact block and the domain allowance both reach screening')
    await removeMailboxSender(prisma, { mailboxId: mailbox.id, list: 'allowed', rule: '@sentry.io' })
    assert.equal((await matchMailboxSender(prisma, { mailboxId: mailbox.id, sender: 'alerts@sentry.io' })).allowed, false)
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})

dbTest('ordinary agent names are atomically unique within a team across Unicode/case variants', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-names-${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Names', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 'Names', projectId: project.id } })
    const outcomes = await Promise.allSettled(['\u00a0René\t', 'RENE\u0301'].map((name) => prisma.agent.create({
      data: { name, organizationId: org.id, teamId: team.id, role: 'assistant' },
    })))
    assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1)
    const loser = outcomes.find((row) => row.status === 'rejected') as PromiseRejectedResult
    assert.equal(loser.reason.code, 'P2002')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})

dbTest('ordinary entitled nonmembers can read a private mailbox operations room within the selected team', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mail-operations-${randomUUID()}` } })
  const users = await Promise.all([0, 1].map(async () => prisma.user.create({ data: {
    email: `${randomUUID()}@test.local`, displayName: 'Operations test',
  } })))
  try {
    const project = await prisma.project.create({ data: { name: 'Operations', organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: 'Operations', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    for (const user of users) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    }
    const agent = await prisma.agent.create({ data: { name: 'Shared Research', organizationId: org.id,
      teamId: team.id, ownerUserId: users[0].id } })
    const room = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: 'Research', slug: 'research', visibility: 'public' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
    const mailbox = await ensureAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id,
      teamId: team.id, createdByUserId: users[0].id, baseDomain: 'nessie.works' })
    assert.equal(await prisma.channelMember.count({ where: { channelId: mailbox.channelId, userId: users[1].id } }), 0)
    const operations = await prisma.thread.findFirstOrThrow({ where: { channelId: mailbox.channelId } })
    assert.equal(await prisma.thread.count({ where: { id: operations.id,
      ...buildViewerThreadWhere(users[1].id, org.id, team.id) } }), 1)
    assert.equal(await prisma.thread.count({ where: { id: operations.id,
      ...buildDisclosureReadableThreadWhere({ userId: users[1].id, organizationId: org.id, teamId: team.id }) } }), 1)
    const conversation = await prisma.emailConversation.create({ data: {
      organizationId: org.id, mailboxId: mailbox.id, subject: 'Mail source',
      threadId: operations.id, lastMessageAt: new Date(),
    } })
    const basis = [{ scopeType: 'email', scopeId: mailbox.id },
      { scopeType: 'email_conversation', scopeId: conversation.id },
      { scopeType: 'channel', scopeId: mailbox.channelId }]
    const reader = () => resolveDisclosureViewer(prisma, org.id, users[1].id, {
      teamId: team.id, requiredScopes: basis,
    })
    assert.equal(viewerSatisfiesBasis(basis, await reader()), true,
      'an entitled nonmember can read operations reports based on their mailbox')
    await prisma.agentBinding.deleteMany({ where: { agentId: agent.id, channelId: room.id } })
    assert.equal(await prisma.thread.count({ where: { id: operations.id,
      ...buildViewerThreadWhere(users[1].id, org.id, team.id) } }), 0, 'loss of agent entitlement closes operations')
    assert.equal(viewerSatisfiesBasis(basis, await reader()), false,
      'loss of agent entitlement closes mail-derived message disclosure too')
  } finally {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((row) => row.id) } } })
    await prisma.$disconnect()
  }
})

dbTest('approved name remediation retains the oldest, avoids reserved suffixes and records exact changes', async () => {
  const prisma = new PrismaClient()
  const schema = `email_name_upgrade_${randomUUID().replaceAll('-', '')}`
  const rolledBack = new Error('scratch schema rolled back')
  try {
    const migration = await readFile(new URL(
      '../../../api/prisma/historical-test-fixtures/20261013115900_remediate_approved_agent_name_collisions/migration.sql',
      import.meta.url), 'utf8')
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}", public`)
      await tx.$executeRawUnsafe(`CREATE TABLE agents (
        id UUID PRIMARY KEY, team_id UUID, name TEXT, created_at TIMESTAMP, updated_at TIMESTAMP,
        deleted_at TIMESTAMP, parent_agent_id UUID, system_managed BOOLEAN NOT NULL DEFAULT false
      )`)
      const team = randomUUID()
      const older = randomUUID()
      const newer = randomUUID()
      await tx.$executeRaw`INSERT INTO agents (id, team_id, name, created_at) VALUES
        (${older}::uuid, ${team}::uuid, 'Scout', '2026-01-01'),
        (${newer}::uuid, ${team}::uuid, 'sCoUt', '2026-01-02'),
        (${randomUUID()}::uuid, ${team}::uuid, 'Scout (2)', '2026-01-01')`
      const start = migration.indexOf('DO $$')
      const setup = migration.slice(0, start).replace(/^--.*$/gm, '')
      for (const statement of setup.split(';').filter((part) => part.trim())) {
        await tx.$executeRawUnsafe(statement)
      }
      await tx.$executeRawUnsafe(migration.slice(start))
      const changes = await tx.$queryRaw<Array<{ agent_id: string; old_name: string; new_name: string }>>`
        SELECT agent_id, old_name, new_name FROM agent_name_remediations`
      assert.deepEqual(changes, [{ agent_id: newer, old_name: 'sCoUt', new_name: 'sCoUt (3)' }])
      const retained = await tx.$queryRaw<Array<{ name: string }>>`SELECT name FROM agents WHERE id = ${older}::uuid`
      assert.equal(retained[0]?.name, 'Scout')
      throw rolledBack
    }, { timeout: 20_000 })
  } catch (error) {
    if (error !== rolledBack) throw error
  } finally {
    await prisma.$disconnect()
  }
})
