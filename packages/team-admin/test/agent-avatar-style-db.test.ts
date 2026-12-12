import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { writeScopedSetting } from '@nessie/runtime'
import {
  AGENT_AVATAR_STYLE_SETTING_KEY,
  DEFAULT_AGENT_AVATAR_STYLE,
  parseStoredAgentAvatarStyle,
} from '@nessie/schemas'

import {
  resolveAgentAvatarStyle,
  resolveAgentAvatarStyleSafely,
  sameAgentAvatarStyle,
  styleForGeneration,
} from '../src/index.js'

/**
 * The team's portrait style, against the real cascade
 * (docs/standards/agent-portraits.md): the team's choice wins over the
 * organisation's, an organisation lock pins it, a person's one-off style is
 * honoured only while nothing is locked, and nothing chosen is the default
 * house style.
 *
 * Cleanup is scoped to this suite's own organisation: no global delete, no
 * global count assertion.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = { organizationId: string; userId: string }
type SeedWithTeam = Seed & { projectId: string; teamId: string }

const seed = async (prisma: PrismaClient): Promise<SeedWithTeam> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Stylist', email: `avatar-style-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `avatar-style-${suffix}` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `avatar-style-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({
    data: { name: `avatar-style-${suffix}`, projectId: project.id },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: SeedWithTeam) => {
  await prisma.scopedSetting.deleteMany({
    where: { organizationId: seeded.organizationId },
  })
  await prisma.team.deleteMany({ where: { id: seeded.teamId } })
  await prisma.project.deleteMany({ where: { id: seeded.projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: seeded.userId } })
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

const withDb = async (
  run: (prisma: PrismaClient, seeded: SeedWithTeam) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await run(prisma, seeded)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
}

const write = (prisma: PrismaClient, seeded: SeedWithTeam, input: {
  locked?: boolean
  scope: 'organization' | 'team'
  value: unknown
}) => writeScopedSetting(prisma, {
  key: AGENT_AVATAR_STYLE_SETTING_KEY,
  locked: input.locked ?? false,
  organizationId: seeded.organizationId,
  scope: input.scope,
  teamId: input.scope === 'team' ? seeded.teamId : null,
  updatedByUserId: seeded.userId,
  value: input.value as never,
})

runDatabaseTest('nothing chosen draws in the default house style', async () => {
  await withDb(async (prisma, seeded) => {
    assert.deepEqual(await resolveAgentAvatarStyle(prisma, seeded), {
      chosen: false, lockedAtScope: null, style: DEFAULT_AGENT_AVATAR_STYLE,
    })
    assert.deepEqual(await resolveAgentAvatarStyleSafely(prisma, seeded), DEFAULT_AGENT_AVATAR_STYLE)
  })
})

runDatabaseTest("the team's choice wins over the organisation's", async () => {
  await withDb(async (prisma, seeded) => {
    await write(prisma, seeded, { scope: 'organization', value: { preset: 'retro-helpers' } })
    assert.deepEqual((await resolveAgentAvatarStyle(prisma, seeded)).style, { preset: 'retro-helpers' })
    await write(prisma, seeded, { scope: 'team', value: { custom: 'watercolour cats', preset: 'custom' } })
    const resolved = await resolveAgentAvatarStyle(prisma, seeded)
    assert.deepEqual(resolved.style, { custom: 'watercolour cats', preset: 'custom' })
    assert.equal(resolved.chosen, true)
    // Another team of the organisation still follows the organisation.
    assert.deepEqual(
      (await resolveAgentAvatarStyle(prisma, { organizationId: seeded.organizationId })).style,
      { preset: 'retro-helpers' },
    )
  })
})

runDatabaseTest('an organisation lock pins the team and every one-off portrait', async () => {
  await withDb(async (prisma, seeded) => {
    // The team chose first; the organisation then pinned a house style over it.
    await write(prisma, seeded, { scope: 'team', value: { preset: 'woodland-guides' } })
    await write(prisma, seeded, { locked: true, scope: 'organization', value: { preset: 'little-nessies' } })
    const resolved = await resolveAgentAvatarStyle(prisma, seeded)
    assert.deepEqual(resolved.style, { preset: 'little-nessies' })
    assert.equal(resolved.lockedAtScope, 'organization')
    assert.deepEqual(styleForGeneration(resolved, { preset: 'retro-helpers' }), {
      pinned: true, style: { preset: 'little-nessies' },
    })
  })
})

runDatabaseTest('a stored value that is not a style draws in the default', async () => {
  await withDb(async (prisma, seeded) => {
    await write(prisma, seeded, { scope: 'team', value: 'hand-drawn cartoon' })
    assert.deepEqual(await resolveAgentAvatarStyleSafely(prisma, seeded), DEFAULT_AGENT_AVATAR_STYLE)
  })
})

test('a one-off style is drawn while nothing is locked', () => {
  const inForce = { chosen: true, lockedAtScope: null, style: { preset: 'enchanted-desk' as const } }
  assert.deepEqual(styleForGeneration(inForce, { preset: 'woodland-guides' }), {
    pinned: false, style: { preset: 'woodland-guides' },
  })
  assert.deepEqual(styleForGeneration(inForce, undefined), { pinned: false, style: { preset: 'enchanted-desk' } })
  assert.deepEqual(styleForGeneration({ ...inForce, lockedAtScope: 'team' }, { preset: 'woodland-guides' }), {
    pinned: true, style: { preset: 'enchanted-desk' },
  })
})

test('a portrait matches the style only in the same preset and words', () => {
  assert.equal(sameAgentAvatarStyle({ preset: 'retro-helpers' }, { preset: 'retro-helpers' }), true)
  assert.equal(sameAgentAvatarStyle({ preset: 'retro-helpers' }, { preset: 'little-nessies' }), false)
  assert.equal(sameAgentAvatarStyle(null, { preset: 'retro-helpers' }), false)
  assert.equal(sameAgentAvatarStyle({ custom: 'cats', preset: 'custom' }, { custom: 'cats', preset: 'custom' }), true)
  assert.equal(sameAgentAvatarStyle({ custom: 'cats', preset: 'custom' }, { custom: 'dogs', preset: 'custom' }), false)
})

test('only the two style shapes parse', () => {
  assert.deepEqual(parseStoredAgentAvatarStyle({ preset: 'woodland-guides' }), { preset: 'woodland-guides' })
  assert.equal(parseStoredAgentAvatarStyle('cartoon'), null)
  assert.equal(parseStoredAgentAvatarStyle({ preset: 'custom' }), null)
  assert.equal(parseStoredAgentAvatarStyle({ preset: 'custom', custom: 'x'.repeat(201) }), null)
  assert.equal(parseStoredAgentAvatarStyle({ preset: 'woodland-guides', custom: 'extra' }), null)
})
