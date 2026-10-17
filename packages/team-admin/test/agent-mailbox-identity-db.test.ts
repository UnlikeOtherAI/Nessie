import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { buildViewerThreadWhere } from '../src/agent-conversation-access.js'
import { buildDisclosureReadableThreadWhere } from '../src/agent-record.js'
import { createAgentMailbox, loadAgentMailbox, updateAgentMailbox, retireAgentMailbox,
  mailboxLabelFromName, previewPersonalAssistantLocalPart } from '../src/agent-mailbox.js'
import { createLocalPrincipals } from './local-principal-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
test('address labels normalize accents and separators without inventing a non-ASCII name', () => {
  assert.equal(mailboxLabelFromName(' René Research '), 'rene-research')
  assert.equal(mailboxLabelFromName('Jane Smith', '.'), 'jane.smith')
  assert.equal(mailboxLabelFromName('研究'), '')
})

dbTest('mailbox identities preserve PA collision reservations across teams and pause/resume', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `email-identity-${randomUUID()}` } })
  const users = await Promise.all([0, 1].map(async () => prisma.user.create({ data: {
    email: `${randomUUID()}@test.local`, displayName: 'Test principal',
  } })))
  await createLocalPrincipals(prisma, org.id, users.map((user) => user.id))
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
    await prisma.personalAssistantMailAssignment.create({ data: {
      organizationId: org.id, principalRef: `reserved-${randomUUID()}`, baseLabel: 'jane.smith.2', collision: 1,
    } })
    const create = (user: number, team: number) => createAgentMailbox(prisma, {
      agentId: agent.id, organizationId: org.id, teamId: teams[team].id,
      createdByUserId: users[user].id, principalUserId: users[user].id,
      defaultDomain: `team${team}.example.nessie.works`, localPart: 'jane.smith.pa',
      personalAssignment: { principalRef: `subject-${users[user].id}`, baseLabel: 'jane.smith' },
    })
    const mailboxes = await Promise.all([create(0, 0), create(1, 0)])
    assert.equal(new Set(mailboxes.map((row) => row.address.split('@')[0])).size, 2)
    assert.deepEqual(new Set(mailboxes.map((row) => row.address.split('@')[0])),
      new Set(['jane.smith.pa', 'jane.smith.3.pa']), 'a numeric base label reserves the rendered .2 suffix')
    const otherTeam = await create(0, 1)
    assert.equal(otherTeam.address.split('@')[0], mailboxes[0].address.split('@')[0])
    assert.equal(await loadAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id,
      teamId: teams[0].id, principalUserId: randomUUID() }), null)
    const first = mailboxes[0]
    const reader = { organizationId: org.id, teamId: teams[0].id, userId: users[0].id, mailboxId: first.id }
    assert.equal(await canReadAgentMailbox(prisma, reader), true)
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, userId: users[1].id }), false,
      'an organisation owner cannot read another person’s PA mailbox')
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, teamId: teams[1].id }), false,
      'the same person cannot read a mailbox through another selected team')
    assert.equal(first.enabled, true)
    assert.equal(first.canSend, false)
    assert.equal(first.sendPolicy, 'approval')
    const renewedOrigin = { userId: users[0].id, consentId: randomUUID() }
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: true, inferenceOrigin: renewedOrigin })
    const renewed = await prisma.agentMailbox.findUniqueOrThrow({
      where: { id: first.id },
      select: { inferenceOrigin: true } })
    assert.deepEqual(renewed.inferenceOrigin, renewedOrigin)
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
    await prisma.emailMessage.update({ where: { id: queued.id }, data: { deliveryState: 'queued' } })
    await retireAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id, teamId: teams[0].id })
    assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })).deliveryState, 'cancelled')
    const retiredLabel = first.address.slice(0, first.address.indexOf('@')).slice(0, -3)
    assert.equal(await previewPersonalAssistantLocalPart(prisma, {
      organizationId: org.id, principalRef: `new-${randomUUID()}`, baseLabel: retiredLabel,
    }), `${retiredLabel}.${retiredLabel === 'jane.smith' ? 4 : 2}.pa`,
    'a new subject cannot reuse a retired final local part or reserved number')
    const normalHomeThread = await prisma.thread.findFirstOrThrow({ where: { channelId: first.channelId,
      emailConversation: { is: null } } })
    assert.equal(await prisma.thread.count({ where: { id: normalHomeThread.id,
      ...buildViewerThreadWhere(users[0].id, org.id, teams[0].id) } }), 1,
    'retiring email cannot hide the person’s ordinary PA conversation')
    const privateAgent = await prisma.agent.create({ data: { name: 'Private Scout', organizationId: org.id,
      teamId: teams[0].id, ownerUserId: users[0].id, visibility: 'private' } })
    const privateMailbox = await createAgentMailbox(prisma, { agentId: privateAgent.id, organizationId: org.id,
      teamId: teams[0].id, createdByUserId: users[0].id, principalUserId: users[0].id,
      defaultDomain: 'team0.example.nessie.works', localPart: 'private-scout' })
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
    await prisma.personalAssistantMailAssignment.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((row) => row.id) } } })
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
  await createLocalPrincipals(prisma, org.id, users.map((user) => user.id))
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
    const mailbox = await createAgentMailbox(prisma, { agentId: agent.id, organizationId: org.id,
      teamId: team.id, createdByUserId: users[0].id, defaultDomain: 'team.org.nessie.works', localPart: 'research' })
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
      '../../../api/prisma/migrations/20261013115900_remediate_approved_agent_name_collisions/migration.sql',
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
