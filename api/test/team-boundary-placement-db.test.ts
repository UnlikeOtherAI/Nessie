import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { PrismaClient } from '@prisma/client'
import { externalAgentHomeKey } from '@nessie/schemas'
import { createAgentMailbox, ensureSharedChannelRootInTransaction } from '@nessie/team-admin'

import { listChannelsForUser } from '../src/services/channels.js'

/**
 * Rooms that belong to one team's channel root (docs/standards/team-model.md
 * → "The team is the data boundary"):
 *
 * - `20261003090100_channel_root_team_homes`, run against the state the
 *   per-team root migration left behind — the organisation's old root handed to
 *   its home team with Team B's agent mailbox room and Team B's external-agent
 *   DM still in it — moves each to Team B's own root, creating that root, and
 *   leaves Team A's own rooms where they are. The database the suite runs on
 *   already applied it, so running it again here is running it on exactly
 *   these rows; a second run changes nothing.
 * - A mailbox claimed for an agent with no project lands in its agent's team's
 *   root, never in the team its owner happened to have selected.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const migrationSql = readFileSync(resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../prisma/migrations/20261003090100_channel_root_team_homes/migration.sql',
), 'utf8')

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const [memberA, memberB] = await Promise.all(['a', 'b'].map((name) =>
    prisma.user.create({ data: { uoaSub: `subject-${name}-${suffix}` } })))
  await prisma.organizationPrincipal.createMany({ data: [memberA!, memberB!].map((user) => ({
    organizationId: organization.id, userId: user.id, uoaSub: user.uoaSub!,
  })) })
  const externalTeamIds = { teamA: `uoa-team-a-${suffix}`, teamB: `uoa-team-b-${suffix}` }
  await prisma.productAccountLink.createMany({ data: [memberA!, memberB!].map((user, index) => ({
    organizationId: organization.id,
    userId: user.id,
    productSlug: 'nessie',
    status: 'linked',
    uoaSub: user.uoaSub!,
    uoaTokenVersion: 1,
    activeOrgId: externalOrgId,
    activeTeamId: index === 0 ? externalTeamIds.teamA : externalTeamIds.teamB,
  })) })
  const team = async (name: string, userId: string) => {
    const anchor = await prisma.project.create({ data: { name: null, organizationId: organization.id } })
    const row = await prisma.team.create({
      data: {
        externalOrgId,
        externalTeamId: name === 'team-a' ? externalTeamIds.teamA : externalTeamIds.teamB,
        name: null,
        projectId: anchor.id,
      },
    })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
    return { externalTeamId: row.externalTeamId!, id: row.id, userId }
  }
  // Team A is older: the per-team root migration handed it the organisation's root.
  const teamA = await team('team-a', memberA!.id)
  const teamB = await team('team-b', memberB!.id)
  const agent = (name: string, teamId: string) => prisma.agent.create({
    data: { name, organizationId: organization.id, role: 'assistant', teamId, visibility: 'team' },
  })
  return {
    agent,
    cleanup: async () => {
      const mailboxes = await prisma.agentMailbox.findMany({ where: { organizationId: organization.id } })
      await prisma.agentMailbox.deleteMany({ where: { organizationId: organization.id } })
      await prisma.channel.deleteMany({ where: { id: { in: mailboxes.map((mailbox) => mailbox.channelId) } } })
      await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [memberA!.id, memberB!.id] } } })
    },
    memberAId: memberA!.id,
    memberBId: memberB!.id,
    organizationId: organization.id,
    suffix,
    teamA,
    teamB,
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const listedIn = async (prisma: PrismaClient, s: Seed, userId: string, teamId: string) =>
  (await listChannelsForUser(prisma, userId, s.organizationId, { selectedTeamId: teamId }, false, {
    isOrganizationAdmin: false,
    uoaIdentity: {
      organizationId: `uoa-org-${s.suffix}`,
      subject: userId === s.memberAId ? `subject-a-${s.suffix}` : `subject-b-${s.suffix}`,
      teamId: teamId === s.teamA.id ? s.teamA.externalTeamId : s.teamB.externalTeamId,
      tokenVersion: 1,
    },
    uoaTeamRoles: {
      [teamId === s.teamA.id ? s.teamA.externalTeamId : s.teamB.externalTeamId]: 'member',
    },
  })).map((channel) => channel.id)

const placementOf = (prisma: PrismaClient, channelId: string) => prisma.channel.findUniqueOrThrow({
  where: { id: channelId },
  select: {
    project: { select: { channelRoot: true, id: true, teamId: true } },
    team: { select: { name: true, projectId: true, systemManaged: true } },
  },
})

runDatabaseTest('the migration moves Team B’s mailbox room and external-agent DM out of Team A’s root', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })

  // What the per-team root migration left: one root, Team A's, holding
  // everything the organisation's root held.
  const rootA = await prisma.$transaction((tx) =>
    ensureSharedChannelRootInTransaction(tx, { organizationId: s.organizationId, teamId: s.teamA.id }))
  const externalSystemA = await prisma.team.create({
    data: { name: 'External Agent System', projectId: rootA.projectId, systemManaged: true },
  })
  const mailboxRoom = async (agentId: string, label: string) => {
    const channel = await prisma.channel.create({
      data: {
        label,
        organizationId: s.organizationId,
        projectId: rootA.projectId,
        slug: `mail-${label}-${s.suffix.slice(0, 8)}`,
        systemChannelType: 'agent_email',
        teamId: rootA.teamId,
        visibility: 'public',
      },
    })
    await prisma.agentMailbox.create({
      data: { address: `${label}-${s.suffix}@mail.example.test`, agentId, channelId: channel.id,
        organizationId: s.organizationId, teamId: s.teamA.id },
    })
    return channel.id
  }
  const mailboxB = await mailboxRoom((await s.agent('Mail B', s.teamB.id)).id, 'b')
  const mailboxA = await mailboxRoom((await s.agent('Mail A', s.teamA.id)).id, 'a')
  const externalDm = (userId: string, externalTeamId: string) => prisma.channel.create({
    data: {
      dmKey: externalAgentHomeKey({ externalTeamId, organizationId: s.organizationId, productSlug: 'deepsignal', userId }),
      label: 'DeepSignal',
      members: { create: [{ userId }] },
      organizationId: s.organizationId,
      projectId: rootA.projectId,
      systemChannelType: 'external_agent',
      teamId: externalSystemA.id,
      type: 'dm',
      visibility: 'private',
    },
    select: { id: true },
  })
  const externalB = (await externalDm(s.memberBId, s.teamB.externalTeamId)).id
  const externalA = (await externalDm(s.memberAId, s.teamA.externalTeamId)).id
  assert.ok((await listedIn(prisma, s, s.memberAId, s.teamA.id)).includes(mailboxB), 'the leak this migration closes')

  await prisma.$executeRawUnsafe(migrationSql)

  const rootB = await prisma.project.findFirstOrThrow({
    where: { channelRoot: true, organizationId: s.organizationId, teamId: s.teamB.id },
    select: { id: true },
  })
  const movedMailbox = await placementOf(prisma, mailboxB)
  assert.deepEqual(movedMailbox.project, { channelRoot: true, id: rootB.id, teamId: s.teamB.id })
  assert.deepEqual(movedMailbox.team, { name: 'Standalone channels', projectId: rootB.id, systemManaged: true })
  const movedExternal = await placementOf(prisma, externalB)
  assert.deepEqual(movedExternal.project, { channelRoot: true, id: rootB.id, teamId: s.teamB.id })
  assert.deepEqual(movedExternal.team, { name: 'External Agent System', projectId: rootB.id, systemManaged: true })
  for (const channelId of [mailboxA, externalA]) {
    assert.equal((await placementOf(prisma, channelId)).project.id, rootA.projectId, 'Team A’s own rooms stay')
  }

  // A second run is a no-op.
  const before = await prisma.channel.findMany({
    where: { organizationId: s.organizationId }, select: { id: true, projectId: true, teamId: true }, orderBy: { id: 'asc' },
  })
  await prisma.$executeRawUnsafe(migrationSql)
  assert.deepEqual(await prisma.channel.findMany({
    where: { organizationId: s.organizationId }, select: { id: true, projectId: true, teamId: true }, orderBy: { id: 'asc' },
  }), before)
  assert.equal(await prisma.project.count({ where: { channelRoot: true, teamId: s.teamB.id } }), 1)

  // Team B's first entry adopts that root, and still seeds its shared rooms:
  // a mailbox's operations room is not one.
  const enteredB = await prisma.$transaction((tx) =>
    ensureSharedChannelRootInTransaction(tx, { organizationId: s.organizationId, teamId: s.teamB.id }))
  assert.equal(enteredB.projectId, rootB.id)
  assert.equal(await prisma.channel.count({ where: { projectId: rootB.id, slug: 'general' } }), 1)

  assert.ok(!(await listedIn(prisma, s, s.memberAId, s.teamA.id)).includes(mailboxB), 'gone from Team A')
  assert.ok((await listedIn(prisma, s, s.memberBId, s.teamB.id)).includes(mailboxB), 'and in Team B')
})

runDatabaseTest('a mailbox for an agent with no project lands in its agent’s team’s root', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.$transaction((tx) =>
    ensureSharedChannelRootInTransaction(tx, { organizationId: s.organizationId, teamId: s.teamA.id }))

  const agentB = await s.agent('Support B', s.teamB.id)
  const mailbox = await createAgentMailbox(prisma, {
    agentId: agentB.id,
    createdByUserId: s.memberBId,
    defaultDomain: 'mail.example.test',
    localPart: `support-${s.suffix.slice(0, 8)}`,
    organizationId: s.organizationId,
    // Claimed by a member standing in the agent's own team.
    teamId: s.teamB.id,
  })

  const placed = await placementOf(prisma, mailbox.channelId)
  assert.equal(placed.project.channelRoot, true)
  assert.equal(placed.project.teamId, s.teamB.id, 'Team B’s root, created for it')
  assert.deepEqual([placed.team.name, placed.team.projectId], ['Standalone channels', placed.project.id])
  assert.ok(!(await listedIn(prisma, s, s.memberAId, s.teamA.id)).includes(mailbox.channelId), 'not in Team A')
  assert.ok((await listedIn(prisma, s, s.memberBId, s.teamB.id)).includes(mailbox.channelId), 'in Team B')
  assert.equal(await prisma.channel.count({ where: { projectId: placed.project.id, slug: 'general' } }), 1,
    'the root it opened is an ordinary one, with its shared rooms')
})
