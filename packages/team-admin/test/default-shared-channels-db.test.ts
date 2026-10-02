import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  ensureSharedChannelRootInTransaction,
  setChannelArchived,
} from '../src/index.js'

/**
 * A team's "Shared channels" is never empty: #general and #random arrive with
 * its channel root. Deleting one is final, because the seed is keyed on the
 * root, not on the channels. Every team has a root of its own.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

/** A real team of the organisation, which a channel root is per. */
const realTeam = async (prisma: PrismaClient, organizationId: string, name: string) => {
  const anchor = await prisma.project.create({ data: { name, organizationId } })
  const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  return team.id
}

const sharedChannels = (prisma: PrismaClient, organizationId: string, teamId: string) =>
  prisma.channel.findMany({
    where: { archivedAt: null, organizationId, project: { channelRoot: true, teamId } },
    // Both defaults come from one createMany and share a createdAt, so the slug
    // breaks the tie; ordering by createdAt alone returned them in either order.
    orderBy: [{ createdAt: 'asc' }, { slug: 'asc' }],
    select: { id: true, label: true, slug: true, visibility: true },
  })

runDatabaseTest('the channel root seeds #general and #random once, and a deleted one stays deleted', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `default-shared-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({
    data: { name: `default-shared-${suffix}` },
  })
  try {
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, role: 'owner', userId: owner.id },
    })
    const teamId = await realTeam(prisma, organization.id, `Team ${suffix}`)
    const root = { organizationId: organization.id, teamId }
    await prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, root))

    const seeded = await sharedChannels(prisma, organization.id, teamId)
    assert.deepEqual(
      seeded.map((channel) => [channel.label, channel.slug, channel.visibility]),
      [['general', 'general', 'public'], ['random', 'random', 'public']],
    )

    const random = seeded.find((channel) => channel.slug === 'random')!
    await setChannelArchived(prisma, {
      archived: true,
      channelId: random.id,
      organizationId: organization.id,
      teamId,
      userId: owner.id,
    })

    // A second resolve — the next organisation materialization, or a person
    // creating a shared channel — must not bring #random back.
    await prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, root))
    assert.deepEqual(
      (await sharedChannels(prisma, organization.id, teamId)).map((channel) => channel.slug),
      ['general'],
    )

    // Another team's root is its own, with its own #general and #random.
    const otherTeamId = await realTeam(prisma, organization.id, `Other ${suffix}`)
    await prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, {
      organizationId: organization.id, teamId: otherTeamId,
    }))
    assert.deepEqual(
      (await sharedChannels(prisma, organization.id, otherTeamId)).map((channel) => channel.slug),
      ['general', 'random'],
    )
    assert.deepEqual(
      (await sharedChannels(prisma, organization.id, teamId)).map((channel) => channel.slug),
      ['general'],
    )
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
    await prisma.$disconnect()
  }
})

runDatabaseTest('a root an older release created empty is seeded on the next resolve', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({
    data: { name: `default-shared-empty-root-${randomUUID()}` },
  })
  try {
    const teamId = await realTeam(prisma, organization.id, `Team ${organization.id}`)
    const project = await prisma.project.create({
      data: { channelRoot: true, name: 'Standalone channels', organizationId: organization.id, teamId },
    })
    await prisma.team.create({
      data: { name: 'Standalone channels', projectId: project.id, systemManaged: true },
    })

    await prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, {
      organizationId: organization.id, teamId,
    }))

    assert.deepEqual(
      (await sharedChannels(prisma, organization.id, teamId)).map((channel) => channel.slug),
      ['general', 'random'],
    )
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
