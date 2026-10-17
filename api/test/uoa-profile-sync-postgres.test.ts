import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { resolveUoaTeamContext } from '../src/services/team-context.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

// A UOA login resolves its Organization 1:1 by `Organization.externalOrgId`.
// Profile assertions below ensure only the stable subject reference persists.

runDatabaseTest('UOA login keeps profile data live instead of persisting a local copy', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `uoa-org-profile-${suffix}`
  const externalTeamId = `uoa-team-profile-${suffix}`
  const email = `profile-sync-${suffix}@example.com`
  const uoaSub = `uoa-sub-profile-${suffix}`
  t.after(async () => {
    await prisma.user.deleteMany({ where: { uoaSub } })
    await prisma.organization.deleteMany({ where: { externalOrgId } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const team = {
    activeOrgId: externalOrgId,
    activeTeamId: externalTeamId,
    teamIds: [externalTeamId],
    teamRoles: { [externalTeamId]: 'member' },
  }

  // Login creates a stable subject reference; UOA profile fields stay absent
  // from the durable product user row.
  const first = await resolveUoaTeamContext(prisma, { email, uoaSub, team })
  assert.ok(first)
  assert.equal(
    (await prisma.organization.findUnique({
      where: { externalOrgId },
      select: { id: true },
    }))?.id,
    first.organizationId,
  )
  const provisioned = await prisma.user.findUniqueOrThrow({
    where: { id: first.userId },
    select: { avatarUrl: true, displayName: true, email: true, uoaSub: true, updatedAt: true },
  })
  assert.equal(provisioned.displayName, null)
  assert.equal(provisioned.email, null)
  assert.equal(provisioned.avatarUrl, null)
  assert.equal(provisioned.uoaSub, uoaSub)

  // Later profile changes remain transient; they do not update the local row.
  const renamed = await resolveUoaTeamContext(prisma, {
    avatarUrl: 'https://uoa.test/ada.png',
    displayName: 'Ada Lovelace',
    email,
    uoaSub,
    team,
  })
  assert.ok(renamed)
  assert.equal(renamed.userId, first.userId)
  const synced = await prisma.user.findUniqueOrThrow({
    where: { id: first.userId },
    select: { avatarUrl: true, displayName: true, updatedAt: true },
  })
  assert.equal(synced.displayName, null)
  assert.equal(synced.avatarUrl, null)

  // Third login with the same claims writes nothing: `updatedAt` is
  // `@updatedAt`, so an unnecessary write would move it.
  const unchanged = await resolveUoaTeamContext(prisma, {
    avatarUrl: 'https://uoa.test/ada.png',
    displayName: 'Ada Lovelace',
    email,
    uoaSub,
    team,
  })
  assert.ok(unchanged)
  const quiet = await prisma.user.findUniqueOrThrow({
    where: { id: first.userId },
    select: { displayName: true, updatedAt: true },
  })
  assert.equal(quiet.displayName, null)
  assert.equal(quiet.updatedAt.getTime(), synced.updatedAt.getTime())

  // An identity refresh without profile claims still leaves no copied profile.
  await resolveUoaTeamContext(prisma, { email, uoaSub, team })
  const preserved = await prisma.user.findUniqueOrThrow({
    where: { id: first.userId },
    select: { avatarUrl: true, displayName: true },
  })
  assert.equal(preserved.displayName, null)
  assert.equal(preserved.avatarUrl, null)
})
