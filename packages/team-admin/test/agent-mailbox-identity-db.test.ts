import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { canReadAgentMailbox } from '@nessie/runtime'
import { createAgentMailbox, loadAgentMailbox, updateAgentMailbox,
  mailboxLabelFromName } from '../src/agent-mailbox.js'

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
    const create = (user: number, team: number) => createAgentMailbox(prisma, {
      agentId: agent.id, organizationId: org.id, teamId: teams[team].id,
      createdByUserId: users[user].id, principalUserId: users[user].id,
      defaultDomain: `team${team}.example.nessie.works`, localPart: 'jane.smith.pa',
      personalAssignment: { principalRef: `subject-${users[user].id}`, baseLabel: 'jane.smith' },
    })
    const mailboxes = await Promise.all([create(0, 0), create(1, 0)])
    assert.equal(new Set(mailboxes.map((row) => row.address.split('@')[0])).size, 2)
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
    assert.equal(first.sendPolicy, 'auto_reply')
    const renewedOrigin = { userId: users[0].id, consentId: randomUUID() }
    await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, canSend: true, inferenceOrigin: renewedOrigin })
    assert.deepEqual((await prisma.agentMailbox.findUniqueOrThrow({ where: { id: first.id },
      select: { inferenceOrigin: true } })).inferenceOrigin, renewedOrigin)
    const paused = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: false })
    assert.equal(paused?.canSend, false)
    assert.equal(paused?.address, first.address)
    const resumed = await updateAgentMailbox(prisma, { mailboxId: first.id, organizationId: org.id,
      teamId: teams[0].id, enabled: true })
    assert.equal(resumed?.id, first.id)
    assert.equal(resumed?.canSend, false)
    const privateAgent = await prisma.agent.create({ data: { name: 'Private Scout', organizationId: org.id,
      teamId: teams[0].id, ownerUserId: users[0].id, visibility: 'private' } })
    const privateMailbox = await createAgentMailbox(prisma, { agentId: privateAgent.id, organizationId: org.id,
      teamId: teams[0].id, createdByUserId: users[0].id, principalUserId: users[0].id,
      defaultDomain: 'team0.example.nessie.works', localPart: 'private-scout' })
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, mailboxId: privateMailbox.id }), true)
    assert.equal(await canReadAgentMailbox(prisma, { ...reader, mailboxId: privateMailbox.id, userId: users[1].id }), false)
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: org.id, userId: users[0].id,
    } }, data: { deactivatedAt: new Date() } })
    assert.equal(await canReadAgentMailbox(prisma, reader), false, 'membership revocation closes personal mail reads')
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
    const outcomes = await Promise.allSettled([' René ', 'RENE\u0301'].map((name) => prisma.agent.create({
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
