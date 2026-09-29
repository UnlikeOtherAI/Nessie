import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, viewerSatisfiesBasis, type LiveEntitlements } from '@nessie/runtime'

import { canReadSpace, loadSpaceViewer, readableKnowledgeSpaceWhere } from '../src/access.js'
import { mapSpace, spaceInclude } from '../src/native-mappers.js'
import { readableSpaceIdsSql } from '../src/native-search-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// A run that reads a team space stamps its reply `team:<teamId>`
// (`scopeForVisibility`). A person who may read that reply must be a person who
// may open the space: before the team arm read team membership, a teammate who
// was never added to the space read replies built from it while the space
// itself stayed shut to them.
dbTest('a team space opens to its team, and no reply from it reaches someone it is shut to', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const emails = ['creator', 'teammate', 'added', 'stranger'].map((role) => `team-space-${role}-${suffix}@test.local`)
  let organizationId: string | null = null
  t.after(async () => {
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { email: { in: emails } } })
    await prisma.$disconnect()
  })

  const organization = await prisma.organization.create({ data: { name: `team-space-access-${suffix}` } })
  organizationId = organization.id
  const [creator, teammate, added, stranger] = await Promise.all(emails.map((email, index) =>
    prisma.user.create({ data: { displayName: `Person ${index}`, email } })))
  const people = [creator!, teammate!, added!, stranger!]
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({ organizationId: organization.id, userId: person.id })),
  })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const [spaceTeam, otherTeam] = await Promise.all([
    prisma.team.create({ data: { name: `space-team-${suffix}`, projectId: project.id } }),
    prisma.team.create({ data: { name: `other-team-${suffix}`, projectId: project.id } }),
  ])
  await prisma.teamMember.createMany({
    data: [
      { teamId: spaceTeam.id, userId: teammate!.id },
      { teamId: otherTeam.id, userId: added!.id },
      { teamId: otherTeam.id, userId: stranger!.id },
    ],
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: creator!.id,
      members: { create: { organizationId: organization.id, userId: added!.id } },
      name: `Saved replies ${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: spaceTeam.id,
      visibility: 'team',
    },
  })
  const record = mapSpace(await prisma.knowledgeSpace.findUniqueOrThrow({
    where: { id: space.id },
    include: spaceInclude,
  }))
  const replyBasis = [{ scopeId: spaceTeam.id, scopeType: 'team' }]

  const accessOf = async (userId: string) => {
    const liveEntitlements: LiveEntitlements = { kind: 'local', organizationId: organization.id, userId }
    const viewer = await loadSpaceViewer(prisma, organization.id, { actorId: userId, actorType: 'user' }, {
      liveEntitlements,
    })
    const where = readableKnowledgeSpaceWhere(organization.id, viewer)
    assert.ok(where)
    const listed = await prisma.knowledgeSpace.count({ where: { AND: [{ id: space.id }, where] } }) === 1
    const searched = (await prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM (${readableSpaceIdsSql(organization.id, viewer)}) readable`,
    )).some((row) => row.id === space.id)
    const opens = canReadSpace(record, viewer)
    // The single read, the list and search give one answer.
    assert.equal(listed, opens, `list disagrees for ${userId}`)
    assert.equal(searched, opens, `search disagrees for ${userId}`)
    const readsReply = viewerSatisfiesBasis(
      replyBasis,
      await resolveDisclosureViewer(prisma, organization.id, userId, { liveEntitlements }),
    )
    return { opens, readsReply }
  }

  // (a) The teammate the space was never shared with: "Everyone on your team".
  assert.deepEqual(await accessOf(teammate!.id), { opens: true, readsReply: true })
  // (b) Someone added from another team opens the space, but a reply derived
  // from it stays theirs to ask for: the stamp names the team, not the list.
  assert.deepEqual(await accessOf(added!.id), { opens: true, readsReply: false })
  assert.deepEqual(await accessOf(stranger!.id), { opens: false, readsReply: false })
  assert.deepEqual(await accessOf(creator!.id), { opens: true, readsReply: false })
  for (const person of people) {
    const { opens, readsReply } = await accessOf(person.id)
    assert.ok(!readsReply || opens, 'a reply from the space reached someone the space is shut to')
  }
})
