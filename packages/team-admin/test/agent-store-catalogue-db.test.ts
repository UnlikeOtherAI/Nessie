import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  AgentListingDetailSchema,
  AgentListingItemsResponseSchema,
  AgentStoreListResponseSchema,
} from '@nessie/schemas'

import {
  AgentStoreError,
  getAgentListing,
  listAgentListings,
  listListingItems,
  readListingItemText,
} from '../src/index.js'
import {
  agentStoreTestDeps,
  createListing,
  createPreparedItem,
  createPublishedListing,
  dbTest,
  withPublisher,
} from './agent-store-db-fixture.js'

/**
 * The catalogue (docs/plans/2026-10-05-agent-store/05-delivery.md, rows 2–4
 * at the service): every read composes the one visibility rule, a listing
 * that is not visible is a missing one, and a record carries nothing a
 * stranger may not read.
 */

const missing = (code: string) => (error: unknown) => error instanceof AgentStoreError && error.code === code

dbTest('every catalogue read answers by the one visibility rule', async () => {
  await withPublisher('catalogue', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const word = `qx${randomUUID().slice(0, 8)}`
      const listingOf = (audience: 'team' | 'organization' | 'global', extra: Record<string, unknown> = {}) =>
        createPublishedListing(prisma, {
          audience, createdByUserId: seed.owner.id, name: `${word} ${audience}`, organizationId: seed.organization.id,
          teamId: seed.teamA.id, ...extra,
        })
      const team = await listingOf('team', { sourceAgentId: seed.agents.steward.id })
      const organization = await listingOf('organization')
      const everyone = await listingOf('global', { installCount: 5, showPublisher: true })
      const draft = await createListing(prisma, {
        createdByUserId: seed.owner.id, name: `${word} draft`, organizationId: seed.organization.id,
        sourceAgentId: seed.agents.private.id, teamId: seed.teamA.id,
      })
      await createPreparedItem(prisma, {
        findings: [{ detector: 'intent.override', end: 4, rationale: 'The model thought so.', start: 0 }],
        kind: 'memory', position: 3, text: 'Keep it short.', versionId: everyone.version.id,
      })

      const asColleague = seed.actor(seed.colleague.id, 'member', seed.teamA.id)
      const asAdminElsewhere = seed.actor(seed.admin.id, 'admin', seed.teamB.id)
      const asStranger = seed.actor(seed.stranger.id, 'owner', seed.otherTeam.id, seed.otherOrganization.id)
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const ids = async (actor: typeof asColleague) => new Set(AgentStoreListResponseSchema.parse(
        await listAgentListings(prisma, actor, { audience: 'all', query: word }),
      ).listings.map((listing) => listing.id))

      assert.deepEqual(await ids(asColleague), new Set([team.listing.id, organization.listing.id, everyone.listing.id]))
      assert.deepEqual(await ids(asAdminElsewhere), new Set([organization.listing.id, everyone.listing.id]),
        'a team listing is absent in a sibling team, for an organisation admin too')
      assert.deepEqual(await ids(asStranger), new Set([everyone.listing.id]), 'another organisation sees only Public')
      assert.equal((await ids(asOwner)).has(draft.id), false, 'a draft is never in the store')

      const narrowed = await listAgentListings(prisma, asColleague, { audience: 'organization', query: word })
      assert.deepEqual(narrowed.listings.map((listing) => listing.id), [organization.listing.id], 'the audience strip narrows on the server')
      const shelf = await listAgentListings(prisma, asColleague, { audience: 'team', category: 'support' })
      assert.ok(shelf.listings.some((listing) => listing.id === team.listing.id))

      for (const [actor, listing] of [[asAdminElsewhere, team], [asStranger, organization]] as const) {
        await assert.rejects(getAgentListing(prisma, deps, actor, listing.listing.slug), missing('AGENT_STORE_LISTING_NOT_FOUND'))
        await assert.rejects(listListingItems(prisma, actor, listing.listing.slug), missing('AGENT_STORE_LISTING_NOT_FOUND'))
        await assert.rejects(readListingItemText(prisma, actor, listing.listing.slug, listing.items[1]?.id ?? ''),
          missing('AGENT_STORE_LISTING_NOT_FOUND'))
      }
      await assert.rejects(getAgentListing(prisma, deps, asColleague, draft.slug), missing('AGENT_STORE_LISTING_NOT_FOUND'))
      const managed = await getAgentListing(prisma, deps, asOwner, draft.slug)
      assert.equal(managed.status, 'draft', 'a manager reads their draft listing')
      assert.equal(managed.manage?.canPublishVersion, true)

      const publicDetail = AgentListingDetailSchema.parse(await getAgentListing(prisma, deps, asStranger, everyone.listing.slug))
      assert.equal(publicDetail.publisherName, seed.organization.name, 'named because its publisher chose to be')
      assert.equal(publicDetail.installCount, 5)
      assert.equal(publicDetail.manage, null)
      assert.deepEqual(publicDetail.viewer, { canInstall: true, installRefusal: null })
      const orgDetail = await getAgentListing(prisma, deps, asColleague, organization.listing.slug)
      assert.deepEqual([orgDetail.publisherName, orgDetail.installCount], [null, null], 'neither is said inside an organisation')

      const items = AgentListingItemsResponseSchema.parse(await listListingItems(prisma, asStranger, everyone.listing.slug))
      assert.equal(items.items.some((item) => item.kind === 'listing'), false, 'the listing’s own words are not an item')
      const text = await readListingItemText(prisma, asStranger, everyone.listing.slug, everyone.items[1]?.id ?? '')
      assert.equal(text.text, 'You answer refund questions.')
      await assert.rejects(readListingItemText(prisma, asStranger, everyone.listing.slug, everyone.items[0]?.id ?? ''),
        missing('AGENT_STORE_ITEM_NOT_FOUND'))

      const serialised = JSON.stringify([
        await listAgentListings(prisma, asStranger, { audience: 'all', query: word }),
        publicDetail, items, text,
      ])
      for (const secret of [seed.agents.steward.id, seed.owner.id, seed.organization.id, 'The model thought so.']) {
        assert.equal(serialised.includes(secret), false, `a stranger's reads never carry ${secret}`)
      }
    } finally {
      await cleanup()
    }
  })
})

// Fails without the fix: the card's "Works here" counted every live copy in
// the team, so a colleague's private hire lit it for a reader whose listing
// page could not name that agent.
dbTest('"Works here" names only a copy the reader may see, as the listing page does', async () => {
  await withPublisher('catalogue-works-here', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      const word = `qw${randomUUID().slice(0, 8)}`
      const listed = await createPublishedListing(prisma, {
        audience: 'organization', createdByUserId: seed.owner.id, name: `${word} desk`,
        organizationId: seed.organization.id, teamId: seed.teamA.id,
      })
      // The owner's private copy of it, in team A.
      await prisma.agentListingInstall.create({
        data: {
          agentId: seed.agents.private.id, installedByUserId: seed.owner.id, includeLearned: false,
          listingId: listed.listing.id, organizationId: seed.organization.id, teamId: seed.teamA.id,
          versionId: listed.version.id,
        },
      })
      const worksHere = async (actor: ReturnType<typeof seed.actor>) => {
        const card = AgentStoreListResponseSchema.parse(
          await listAgentListings(prisma, actor, { audience: 'all', query: word }),
        ).listings.find((listing) => listing.id === listed.listing.id)
        const page = AgentListingDetailSchema.parse(await getAgentListing(prisma, deps, actor, listed.listing.slug))
        return { card: card?.installedHere, names: page.installs.map((install) => install.agentName),
          page: page.installedHere }
      }

      assert.deepEqual(await worksHere(seed.actor(seed.colleague.id, 'member', seed.teamA.id)),
        { card: false, names: [], page: false }, 'a colleague is not told about somebody else’s private copy')
      assert.deepEqual(await worksHere(seed.actor(seed.owner.id, 'member', seed.teamA.id)),
        { card: true, names: ['Private'], page: true }, 'its owner sees their own copy on the card and the page')
      assert.deepEqual(await worksHere(seed.actor(seed.owner.id, 'member', seed.teamB.id)),
        { card: false, names: [], page: false }, 'another team has no copy at all')
    } finally {
      await cleanup()
    }
  })
})
