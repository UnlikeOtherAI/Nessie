import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import {
  AGENT_DESIGNER_BLUEPRINT,
  createChannelForUser,
  deleteProject,
  ensureGlobalAgentBootstrap,
  STANDALONE_CHANNEL_TEAM_NAME,
} from '@nessie/team-admin'

import { listChannelsForUser } from '../src/services/channels.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Where the system teams live, and what that protects.
 *
 * Every person's Personal Assistant DM and global-agent home DM hang from a
 * hidden system team. Those teams used to be created under the project of
 * whichever user team seeded them first, so deleting that project — a local
 * install's first team, say — soft-deleted every member's assistant and Agent
 * Designer conversation with it, and the bootstrap, which cleared only
 * `archivedAt`, never brought them back. They now hang from the team's own
 * channel-root project, which `deleteProject` refuses and whose `teamId` keeps
 * every home inside that team. Real rows throughout: the failure was three
 * tables deep and a fake cannot see the soft delete.
 *
 * Cleanup is scoped to each test's own organisation and user.
 */

type Seed = {
  organizationId: string
  prisma: PrismaClient
  projectId: string
  teamId: string
  userId: string
}

const seed = async (label: string): Promise<Seed> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `${label}-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `${label}-${suffix}` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `${label} first project`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `${label} first team`, projectId: project.id },
  })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({
    data: { role: 'owner', teamId: team.id, userId: user.id },
  })
  return { organizationId: organization.id, prisma, projectId: project.id, teamId: team.id, userId: user.id }
}

const teardown = async (value: Seed): Promise<void> => {
  await value.prisma.organization.deleteMany({ where: { id: value.organizationId } })
  await value.prisma.user.deleteMany({ where: { id: value.userId } })
  await value.prisma.$disconnect()
}

const bootstrapBoth = async (value: Seed) => {
  const assistant = await ensurePersonalAssistantBootstrap(value.prisma, {
    organizationId: value.organizationId,
    teamId: value.teamId,
    userId: value.userId,
  })
  const designer = await ensureGlobalAgentBootstrap(value.prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT,
    organizationId: value.organizationId,
    teamId: value.teamId,
    userId: value.userId,
  })
  return { assistant, designer }
}

const systemDms = async (value: Seed) =>
  value.prisma.channel.findMany({
    where: {
      organizationId: value.organizationId,
      systemChannelType: { in: ['personal_assistant', 'system_agent'] },
    },
    select: {
      archivedAt: true,
      deletedAt: true,
      dmKey: true,
      project: { select: { channelRoot: true, teamId: true } },
      team: { select: { name: true, project: { select: { channelRoot: true } } } },
    },
    orderBy: { dmKey: 'asc' },
  })

dbTest('system teams hang from the team’s channel root, and deleting its first project leaves the DMs', async () => {
  const value = await seed('system-teams-root')
  try {
    const { assistant, designer } = await bootstrapBoth(value)

    // Both teams, and both DMs, under the team's own undeletable container.
    for (const dm of await systemDms(value)) {
      assert.equal(dm.project.channelRoot, true, dm.dmKey ?? '')
      assert.equal(dm.project.teamId, value.teamId, dm.dmKey ?? '')
      assert.equal(dm.team.project.channelRoot, true, dm.dmKey ?? '')
    }

    // The seed project — the user's own — is deletable, and its deletion is the
    // path that used to take every system DM with it.
    assert.deepEqual(
      await deleteProject(value.prisma, {
        actorUserId: value.userId,
        organizationId: value.organizationId,
        projectId: value.projectId,
      }),
      { kind: 'deleted' },
    )

    const listed = await listChannelsForUser(
      value.prisma, value.userId, value.organizationId, { selectedTeamId: value.teamId },
    )
    const listedIds = new Set(listed.map((channel) => channel.id))
    assert.ok(listedIds.has(assistant.channelId), 'the Personal Assistant DM still lists')
    assert.ok(listedIds.has(designer.channelId), 'the Agent Designer DM still lists')
    for (const dm of await systemDms(value)) {
      assert.equal(dm.deletedAt, null, dm.dmKey ?? '')
      assert.equal(dm.archivedAt, null, dm.dmKey ?? '')
    }
  } finally {
    await teardown(value)
  }
})

dbTest('a standalone channel still lands in the root\'s own team beside the system teams', async () => {
  const value = await seed('system-teams-standalone')
  try {
    // The Personal Assistant's team is created under the root FIRST, so any
    // "a system-managed team under the root" lookup would find it before the
    // root's own team.
    await bootstrapBoth(value)

    const channel = await createChannelForUser(value.prisma, {
      label: `shared-${randomUUID().slice(0, 8)}`,
      organizationId: value.organizationId,
      selectedTeamId: value.teamId,
      scope: 'standalone',
      userId: value.userId,
      visibility: 'public',
    })
    assert.ok(channel)
    const placed = await value.prisma.channel.findUniqueOrThrow({
      where: { id: channel.id },
      select: { team: { select: { name: true, project: { select: { channelRoot: true } } } } },
    })
    assert.equal(placed.team.name, STANDALONE_CHANNEL_TEAM_NAME)
    assert.equal(placed.team.project.channelRoot, true)

    // And exactly one root project for the team: a root whose own team was
    // found by name is not mistaken for a missing root.
    assert.equal(
      await value.prisma.project.count({
        where: { channelRoot: true, organizationId: value.organizationId, teamId: value.teamId },
      }),
      1,
    )
  } finally {
    await teardown(value)
  }
})

dbTest('the migration moves the legacy rows and restores the DMs a deletion took', async (t) => {
  const databaseUrl = process.env.DATABASE_URL
  assert.ok(databaseUrl)
  const schema = `system_teams_${randomUUID().replaceAll('-', '')}`
  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET search_path TO "${schema}"`)
  t.after(async () => {
    await client.query('ROLLBACK').catch(() => undefined)
    try {
      await client.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await client.end()
    }
  })

  // This migration's complete SQL footprint is these four tables. An
  // isolated schema lets its global backfill and deployment lock operate on
  // the historical fixture only, without replaying either against other
  // suites' organisations or holding their write tables locked.
  await client.query(`
    CREATE TABLE organizations (id uuid PRIMARY KEY);
    CREATE TABLE projects (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      organization_id uuid NOT NULL REFERENCES organizations(id),
      team_id uuid,
      channel_root boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE teams (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      project_id uuid NOT NULL REFERENCES projects(id),
      system_managed boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    );
    CREATE TABLE channels (
      id uuid PRIMARY KEY,
      organization_id uuid NOT NULL REFERENCES organizations(id),
      project_id uuid NOT NULL REFERENCES projects(id),
      team_id uuid NOT NULL REFERENCES teams(id),
      system_channel_type text,
      deleted_at timestamptz,
      archived_at timestamptz,
      updated_at timestamptz NOT NULL
    );
  `)
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const paTeamId = randomUUID()
  const designerTeamId = randomUUID()
  const paDmId = randomUUID()
  const designerDmId = randomUUID()
  const now = new Date()
  await client.query('INSERT INTO organizations (id) VALUES ($1)', [organizationId])
  await client.query(
    'INSERT INTO projects (id, name, organization_id, team_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)',
    [projectId, 'Legacy user project', organizationId, teamId, now],
  )
  await client.query(
    'INSERT INTO teams (id, name, project_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)',
    [teamId, 'User team', projectId, now],
  )
  await client.query(
    `INSERT INTO teams (id, name, project_id, system_managed, created_at, updated_at)
     VALUES ($1, $2, $3, true, $4, $4), ($5, $6, $3, true, $4, $4)`,
    [paTeamId, 'Personal Assistant System', projectId, now, designerTeamId, 'Global Agent System'],
  )
  await client.query(
    `INSERT INTO channels (
       id, organization_id, project_id, team_id, system_channel_type,
       deleted_at, archived_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7), ($8, $2, $3, $9, $10, $6, $6, $7)`,
    [
      paDmId, organizationId, projectId, paTeamId, 'personal_assistant', now, now,
      designerDmId, designerTeamId, 'system_agent',
    ],
  )
  const legacy = { designerDmId, paDmId }
  try {
    // No root yet: this organisation predates the shared-channel root too.
    assert.equal(
      Number((await client.query('SELECT count(*) FROM projects WHERE channel_root')).rows[0].count),
      0,
    )

    const sql = await readFile(
      new URL('../prisma/migrations/20260926170000_system_teams_under_channel_root/migration.sql', import.meta.url),
      'utf8',
    )
    await client.query('BEGIN')
    await client.query(`SET LOCAL search_path TO "${schema}"`)
    await client.query(sql)
    await client.query('COMMIT')

    const rootResult = await client.query(
      'SELECT id FROM projects WHERE channel_root AND organization_id = $1', [organizationId],
    )
    assert.equal(rootResult.rowCount, 1)
    const rootId = rootResult.rows[0].id as string
    const root = await client.query('SELECT name, system_managed FROM teams WHERE project_id = $1', [rootId])
    assert.deepEqual(
      root.rows.map((team) => team.name).sort(),
      ['Global Agent System', 'Personal Assistant System', STANDALONE_CHANNEL_TEAM_NAME],
    )
    assert.ok(root.rows.every((team) => team.system_managed))
    for (const channelId of [legacy.paDmId, legacy.designerDmId]) {
      const dm = await client.query(
        'SELECT archived_at, deleted_at, project_id FROM channels WHERE id = $1', [channelId],
      )
      assert.equal(dm.rows[0].project_id, rootId)
      assert.equal(dm.rows[0].deleted_at, null)
      assert.equal(dm.rows[0].archived_at, null)
    }
    // The user's own project and team are untouched.
    const originalTeam = await client.query('SELECT project_id FROM teams WHERE id = $1', [teamId])
    assert.equal(originalTeam.rows[0].project_id, projectId)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
  }
})
