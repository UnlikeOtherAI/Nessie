import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import type { AppCategory, AuthorizedActionContext } from '@nessie/schemas'

import {
  compileCatalogWhere,
  searchStoreApps,
  storeCatalogWhere,
} from '../src/index.js'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'

/**
 * The two halves of the store's search that only a real database can answer.
 *
 * 1. **The compiled SQL predicate and `storeCatalogWhere` select the same
 *    rows.** The ranking query cannot hydrate a candidate list first, so it
 *    carries the visibility rule itself — and a hand-written `WHERE` there is
 *    the one place the tenancy floor could be dropped without anything else
 *    noticing. Comparing the compiler's output to a hand-written expectation
 *    would only restate it; running both against the same rows does not.
 * 2. **Rank comes from the trigger-maintained `search_vector` weights.** An
 *    alias is weight A and prose is weight D, so "pentestrix" must reach the
 *    app that lists it as an alias before the one that merely mentions it — a
 *    property of the index, not of any TypeScript this suite could exercise.
 *
 * Entries are created through the restricted client under the original
 * selected-Team fixture. The predicate agreement is read inside one
 * `RepeatableRead` snapshot because another suite may be writing catalogue
 * rows at the same time.
 */

type SharedFixture = Awaited<ReturnType<typeof import('../../team-admin/test/shared-team-postgres-fixture.js').createSharedTeamFixture>>
type DatabaseBody = (fixture: SharedFixture) => Promise<void>

type EntrySeed = {
  label: string
  moderationState: 'discovered' | 'curated' | 'approved' | 'hidden'
  trustLevel?: 'nessie' | 'verified' | 'community' | 'unknown' | 'blocked'
  visibility?: 'public' | 'private'
  status?: 'draft' | 'pending_approval' | 'published' | 'rejected' | 'deprecated'
  ownerUserId?: string | null
  description?: string
  aliases?: string[]
  primaryCategory?: AppCategory
}

const actorIn = (organizationId: string, userId: string): AuthorizedActionContext =>
  ({
    tenant: { organizationId },
    actor: { actorId: userId, actorType: 'user', roles: [] },
    actionContext: {},
  }) as unknown as AuthorizedActionContext

const runIfDatabase = (name: string, body: DatabaseBody): void => {
  const register = process.env.DATABASE_URL ? test : test.skip
  register(name, async () => withSharedTeamFixture(async (fixture) =>
    await fixture.run(0, 0, async () => await body(fixture))))
}

const team0 = (fixture: SharedFixture) => ({
  prisma: fixture.db,
  organizationId: fixture.organization.id,
  teamId: fixture.teams[0]!.id,
  adaId: fixture.people[0]!.id,
  graceId: fixture.people[1]!.id,
})

const seedEntry = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  creatorId: string,
  seed: EntrySeed,
): Promise<string> => {
  const created = await prisma.mcpCatalogEntry.create({
    data: {
      organizationId,
      teamId,
      name: `${seed.label}-${randomUUID()}`,
      label: seed.label,
      description: seed.description ?? 'no prose',
      protocol: 'http',
      authMethod: 'none',
      createdBy: creatorId,
      moderationState: seed.moderationState,
      trustLevel: seed.trustLevel ?? 'community',
      visibility: seed.visibility ?? 'public',
      status: seed.status ?? 'published',
      ownerUserId: seed.ownerUserId ?? null,
      aliases: seed.aliases ?? [],
      primaryCategory: seed.primaryCategory ?? 'development',
    },
    select: { id: true },
  })
  return created.id
}

/** Both readings of the same clause, over whatever the catalogue holds. */
const idsBothWays = async (
  prisma: PrismaClient,
  where: Prisma.McpCatalogEntryWhereInput,
): Promise<{ viaPrisma: string[]; viaSql: string[] }> =>
  prisma.$transaction(
    async (tx) => {
      const rows = await tx.mcpCatalogEntry.findMany({ where, select: { id: true } })
      const raw = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT e."id"::text AS id
        FROM "mcp_catalog_entries" e
        WHERE ${compileCatalogWhere(where)}
      `)
      return {
        viaPrisma: rows.map((row) => row.id).sort(),
        viaSql: raw.map((row) => row.id).sort(),
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )

runIfDatabase('the compiled SQL predicate lists exactly what the Prisma store clause lists', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId, graceId } = team0(fixture)
  const otherTeamId = fixture.teams[1]!.id
  const listed = {
    approved: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Listed Approved', moderationState: 'approved',
    }),
    curatedPublic: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Listed Curated', moderationState: 'curated',
    }),
    ownDraft: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Ada Draft', moderationState: 'curated', visibility: 'private', status: 'draft',
      ownerUserId: adaId,
    }),
  }
  const withheld = {
    otherDraft: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Grace Draft', moderationState: 'curated', visibility: 'private', status: 'draft',
      ownerUserId: graceId,
    }),
    hidden: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Rejected', moderationState: 'hidden',
    }),
    blocked: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Blocked', moderationState: 'approved', trustLevel: 'blocked',
    }),
    undiscovered: await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Registry Row', moderationState: 'discovered',
    }),
  }
  const foreign = await fixture.run(1, 0, () => seedEntry(prisma, orgId, otherTeamId, adaId, {
    label: 'Other Team', moderationState: 'approved',
  }))

  const ada = await idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, adaId)))
  assert.deepEqual(ada.viaSql, ada.viaPrisma)
  for (const id of Object.values(listed)) assert.ok(ada.viaPrisma.includes(id), `missing ${id}`)
  for (const id of Object.values(withheld)) assert.ok(!ada.viaPrisma.includes(id), `leaked ${id}`)
  assert.ok(!ada.viaPrisma.includes(foreign), `leaked ${foreign}`)

  const grace = await fixture.run(0, 1, () =>
    idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, graceId))))
  assert.deepEqual(grace.viaSql, grace.viaPrisma)
  assert.ok(!grace.viaPrisma.includes(listed.ownDraft))
  assert.ok(grace.viaPrisma.includes(withheld.otherDraft))

  const otherTeam = await fixture.run(1, 0, () =>
    idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, adaId))))
  assert.deepEqual(otherTeam.viaSql, otherTeam.viaPrisma)
  for (const id of Object.values(listed)) assert.ok(!otherTeam.viaPrisma.includes(id))
  assert.ok(otherTeam.viaPrisma.includes(foreign))
})

runIfDatabase('a person can add the same private app name in separate Teams', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId } = team0(fixture)
  const otherTeamId = fixture.teams[1]!.id
  const name = `private-app-${randomUUID()}`
  const create = (selectedTeamId: string) => prisma.mcpCatalogEntry.create({
    data: {
      organizationId: orgId,
      teamId: selectedTeamId,
      name,
      label: 'Private app',
      description: '',
      protocol: 'http',
      authMethod: 'none',
      createdBy: adaId,
      ownerUserId: adaId,
      moderationState: 'curated',
      visibility: 'private',
      status: 'published',
    },
    select: { id: true, organizationId: true },
  })

  const first = await create(teamId)
  const second = await fixture.run(1, 0, () => create(otherTeamId))
  assert.notEqual(first.id, second.id)
  assert.equal(first.organizationId, second.organizationId)

  const firstTeam = await idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, adaId)))
  assert.deepEqual(firstTeam.viaSql, firstTeam.viaPrisma)
  assert.ok(firstTeam.viaPrisma.includes(first.id))
  assert.ok(!firstTeam.viaPrisma.includes(second.id))

  const secondTeam = await fixture.run(1, 0, () =>
    idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, adaId))))
  assert.deepEqual(secondTeam.viaSql, secondTeam.viaPrisma)
  assert.ok(!secondTeam.viaPrisma.includes(first.id))
  assert.ok(secondTeam.viaPrisma.includes(second.id))
})

runIfDatabase('the tenancy floor includes the curated instance catalogue under both readings', async (fixture) => {
  const { prisma, organizationId: orgId, adaId } = team0(fixture)
  const firstParty = await prisma.mcpCatalogEntry.findFirst({
    where: { organizationId: null, name: 'deep-water', status: 'published', visibility: 'public' },
    select: { id: true },
  })
  assert.ok(firstParty, 'the committed public DeepWater descriptor is available to the Team')
  const both = await idsBothWays(prisma, storeCatalogWhere(actorIn(orgId, adaId)))
  assert.deepEqual(both.viaSql, both.viaPrisma)
  assert.ok(both.viaPrisma.includes(firstParty.id))
})

runIfDatabase('an alias match outranks a description match', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId } = team0(fixture)
    // A token nothing else in the catalogue can match, so the assertion is about
    // these two rows and not about whatever else the instance has ingested.
    const token = 'pentestrix'
    const alias = await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'DeepTest', moderationState: 'approved', aliases: [token],
      description: 'security review companion',
    })
    // Sorts first alphabetically, so a tie on rank would put it ahead: the
    // assertion fails unless the weights are doing the work.
    const prose = await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Aardvark Notes', moderationState: 'approved',
      description: `a ${token} report writer for ${token} findings and ${token} retests`,
    })

    const found = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: token,
      connectedIds: [],
      limit: 100,
    })

    assert.deepEqual(found.ids, [alias, prose])
    assert.equal(found.countsByCategory.get('development'), 2)
})

runIfDatabase('the counts are the whole match set while the rows stop at the limit', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId } = team0(fixture)
    const token = 'quokkatronic'
    for (let index = 0; index < 4; index += 1) {
      await seedEntry(prisma, orgId, teamId, adaId, {
        label: `Quokka ${index}`, moderationState: 'approved', aliases: [token],
      })
    }
    await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Quokka Analytics', moderationState: 'approved', aliases: [token],
      primaryCategory: 'analytics',
    })

    const found = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: token,
      connectedIds: [],
      limit: 2,
    })

    // "Show all 5" from a page of 2 — the number the screen says out loud can
    // only come from the count query.
    assert.equal(found.ids.length, 2)
    assert.equal(found.countsByCategory.get('development'), 4)
    assert.equal(found.countsByCategory.get('analytics'), 1)

    // The category filter narrows the slice and leaves those counts alone.
    const narrowed = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: token,
      category: 'analytics',
      connectedIds: [],
      limit: 100,
    })
    assert.equal(narrowed.ids.length, 1)
    assert.equal(narrowed.countsByCategory.get('development'), 4)
})

runIfDatabase('equally relevant apps put the caller own connections first', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId } = team0(fixture)
    const token = 'wobblenaut'
    // Same shape, same alias, so the weights score them identically and the
    // tiebreak is the only thing left to decide the order.
    const ids: string[] = []
    for (const suffix of ['Alpha', 'Bravo', 'Charlie']) {
      ids.push(await seedEntry(prisma, orgId, teamId, adaId, {
        label: `Wobble ${suffix}`, moderationState: 'approved', aliases: [token],
      }))
    }

    const byName = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: token,
      connectedIds: [],
      limit: 100,
    })
    assert.deepEqual(byName.ids, ids, 'a rank tie falls back to the rendered name')

    const connectedLast = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: token,
      connectedIds: [ids[2] as string],
      limit: 100,
    })
    assert.deepEqual(connectedLast.ids, [ids[2], ids[0], ids[1]])
})

runIfDatabase('a mistyped query falls through to the trigram lane, still inside the floor', async (fixture) => {
  const { prisma, organizationId: orgId, teamId, adaId } = team0(fixture)
  const otherTeamId = fixture.teams[1]!.id
    const mine = await seedEntry(prisma, orgId, teamId, adaId, {
      label: 'Zyxwomble', moderationState: 'approved',
    })
    const foreign = await fixture.run(1, 0, () => seedEntry(prisma, orgId, otherTeamId, adaId, {
      label: 'Zyxwomble', moderationState: 'approved',
    }))

    const found = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: 'zyxwomble',
      connectedIds: [],
      limit: 100,
    })
    assert.deepEqual(found.ids, [mine])

    const mistyped = await searchStoreApps(prisma, {
      where: storeCatalogWhere(actorIn(orgId, adaId)),
      query: 'zyxwomblle',
      connectedIds: [],
      limit: 100,
    })
    // The fallback lane compiles and runs the same predicate: a fuzzy match is
    // still only ever a match inside the caller's own tenancy.
    assert.ok(mistyped.ids.includes(mine))
    assert.ok(!mistyped.ids.includes(foreign))
})
