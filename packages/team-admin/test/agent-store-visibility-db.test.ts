import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'

import {
  agentListingVisibleSql,
  agentListingVisibleWhere,
  writeTeamInterface,
  type AgentStoreReader,
  type AgentStoreViewer,
} from '../src/index.js'
import { createListing, createMember, createOrganization, createTeam, dbTest, removeTenants } from './agent-store-db-fixture.js'

/**
 * Who sees a listing (docs/plans/2026-10-05-agent-store/05-delivery.md,
 * case 2). One organisation with two teams and a second organisation; a
 * listing at every audience and in every state that reaches nobody. Each
 * viewer gets exactly the rows the rule names, from the Prisma filter and
 * from the SQL twin alike — and an organisation owner standing in another
 * team is no exception to the team arm. A family's listing reaches only that
 * family, and a family reads nothing from a work team, whatever the audience.
 */

dbTest('a listing reaches exactly its audience, from either renderer', async (t) => {
  const prisma = new PrismaClient()
  const first = await createOrganization(prisma, 'visibility-first')
  const second = await createOrganization(prisma, 'visibility-second')
  const teamA = await createTeam(prisma, first.id, `Team A ${randomUUID()}`)
  const teamB = await createTeam(prisma, first.id, `Team B ${randomUUID()}`)
  const teamC = await createTeam(prisma, second.id, `Team C ${randomUUID()}`)
  const publisher = await createMember(prisma, first.id, 'member', [teamA.id])
  const owner = await createMember(prisma, first.id, 'owner', [teamA.id, teamB.id])
  const stranger = await createMember(prisma, second.id, 'member', [teamC.id])
  const familyOrganization = await createOrganization(prisma, 'visibility-family')
  const familyTeam = await createTeam(prisma, familyOrganization.id, `Family ${randomUUID()}`)
  const parent = await createMember(prisma, familyOrganization.id, 'owner', [familyTeam.id])
  await writeTeamInterface(prisma, { interface: 'family', teamId: familyTeam.id, updatedByUserId: parent.id })
  t.after(() => removeTenants(prisma, [first.id, second.id, familyOrganization.id],
    [publisher.id, owner.id, stranger.id, parent.id]).then(() => prisma.$disconnect()))

  const inA = { createdByUserId: publisher.id, organizationId: first.id, teamId: teamA.id }
  const listings = {
    team: await createListing(prisma, { ...inA, audience: 'team', name: 'team', status: 'listed' }),
    organization: await createListing(prisma, { ...inA, audience: 'organization', name: 'organization', status: 'listed' }),
    global: await createListing(prisma, { ...inA, audience: 'global', name: 'global', status: 'listed' }),
    draft: await createListing(prisma, { ...inA, name: 'draft', status: 'draft' }),
    withdrawn: await createListing(prisma, { ...inA, name: 'withdrawn', status: 'withdrawn' }),
    removed: await createListing(prisma, { ...inA, name: 'removed', status: 'removed' }),
    teamB: await createListing(prisma, {
      audience: 'team', createdByUserId: owner.id, name: 'teamB', organizationId: first.id, status: 'listed', teamId: teamB.id,
    }),
    familyGlobal: await createListing(prisma, {
      audience: 'global', createdByUserId: parent.id, name: 'familyGlobal', organizationId: familyOrganization.id,
      status: 'listed', teamId: familyTeam.id,
    }),
    familyTeam: await createListing(prisma, {
      audience: 'team', createdByUserId: parent.id, name: 'familyTeam', organizationId: familyOrganization.id,
      status: 'listed', teamId: familyTeam.id,
    }),
  }
  const ours = Object.values(listings).map((listing) => listing.id)
  const names = (rows: Array<{ name: string }>) => rows.map((row) => row.name).sort()

  const seenBy = async (place: AgentStoreViewer, readerInterface: AgentStoreReader['interface'] = 'work')
    : Promise<string[]> => {
    const viewer: AgentStoreReader = { ...place, interface: readerInterface }
    const viaPrisma = names(await prisma.agentListing.findMany({
      where: { AND: [agentListingVisibleWhere(viewer), { id: { in: ours } }] },
      select: { name: true },
    }))
    const viaSql = names(await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT l."name" FROM "agent_listings" AS l
       WHERE ${agentListingVisibleSql(viewer, 'l')}
         AND l."id" IN (${Prisma.join(ours.map((id) => Prisma.sql`${id}::uuid`))})`)
    assert.deepEqual(viaSql, viaPrisma, 'the SQL twin and the Prisma filter return the same rows')
    return viaPrisma
  }

  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: teamA.id, userId: publisher.id }),
    ['global', 'organization', 'team'], 'its own team sees every audience; nobody sees a draft, withdrawn or removed one')
  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: teamB.id, userId: owner.id }),
    ['global', 'organization', 'teamB'], 'a sibling team sees the organisation and public ones, never the team one — '
      + 'for an organisation owner standing there too')
  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: teamA.id, userId: owner.id }),
    ['global', 'organization', 'team'], 'the same owner back in team A')
  assert.deepEqual(await seenBy({ organizationId: second.id, teamId: teamC.id, userId: stranger.id }),
    ['global'], 'another organisation sees only the public one')
  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: teamC.id, userId: stranger.id }), ['global', 'organization'],
    'a team id from another organisation opens no team arm')
  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: '', userId: publisher.id }), ['global', 'organization'],
    'a viewer with no team has no team arm, rather than every team')

  assert.deepEqual(await seenBy({ organizationId: familyOrganization.id, teamId: familyTeam.id, userId: parent.id },
    'family'), ['familyGlobal', 'familyTeam'], 'a family reads only its own listings, and no public one of a work team')
  assert.deepEqual(await seenBy({ organizationId: second.id, teamId: teamC.id, userId: stranger.id }, 'family'), [],
    'another family reads nothing of the first family, its public listing included')

  await prisma.agentListing.update({ where: { id: listings.team.id }, data: { audience: null, status: 'withdrawn' } })
  assert.deepEqual(await seenBy({ organizationId: first.id, teamId: teamA.id, userId: publisher.id }), ['global', 'organization'],
    'a withdrawn listing leaves the store at once')
})
