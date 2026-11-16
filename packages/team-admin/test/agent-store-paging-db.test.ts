import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { listAgentListings, listMyListings, listMyListingsPage, listPublishableAgents } from '../src/index.js'
import { agentStoreTestDeps, createListing, dbTest, withPublisher } from './agent-store-db-fixture.js'

/**
 * Agents for hire is paged in the database wherever it lists: search results
 * by offset under one ranked order, Yours a page at a time with the manage
 * decision run only for that page's rows, and the publish picker's search.
 */
dbTest('store search, Yours and the publish picker page in the database', async () => {
  await withPublisher('paging', async (prisma, seed) => {
    const { cleanup, deps } = agentStoreTestDeps(prisma)
    try {
      // Search: seven matches, read three at a time, are the seven, once each, in one order.
      const word = `qp${randomUUID().slice(0, 8)}`
      for (let i = 0; i < 7; i++) {
        await createListing(prisma, { audience: 'global', category: i % 2 ? 'support' : 'sales',
          createdByUserId: seed.owner.id, name: `${word} agent ${i}`, organizationId: seed.organization.id,
          status: 'listed', summary: `${word} helps`, teamId: seed.teamA.id })
      }
      const asOwner = seed.actor(seed.owner.id, 'member', seed.teamA.id)
      const pages = []
      for (const offset of [0, 3, 6]) {
        pages.push(await listAgentListings(prisma, asOwner, { audience: 'all', limit: 3, offset, query: word }))
      }
      const ids = pages.flatMap((page) => page.listings.map((listing) => listing.id))
      assert.deepEqual(pages.map((page) => page.listings.length), [3, 3, 1])
      assert.equal(new Set(ids).size, 7, 'no match twice, none missed')
      const whole = await listAgentListings(prisma, asOwner, { audience: 'all', query: word })
      assert.deepEqual(ids, whole.listings.map((listing) => listing.id), 'the pages are the one ranked order')
      assert.equal(pages[2]!.categories.reduce((sum, entry) => sum + entry.count, 0), 7, 'counts cover every page')

      // Yours: the owner's own listings, the admin's view of the whole team, a page at a time.
      for (let i = 0; i < 4; i++) {
        await createListing(prisma, { createdByUserId: seed.owner.id, name: `Mine ${i}`,
          organizationId: seed.organization.id, teamId: seed.teamA.id })
      }
      await createListing(prisma, { createdByUserId: seed.owner.id, name: 'Steward listing',
        organizationId: seed.organization.id, sourceAgentId: seed.agents.steward.id, teamId: seed.teamA.id })
      await createListing(prisma, { createdByUserId: seed.colleague.id, name: 'Colleague listing',
        organizationId: seed.organization.id, teamId: seed.teamA.id })
      for (const [label, actor] of [
        ['owner', asOwner], ['admin', seed.actor(seed.admin.id, 'admin', seed.teamA.id)],
        ['colleague', seed.actor(seed.colleague.id, 'member', seed.teamA.id)],
      ] as const) {
        const everything = (await listMyListings(prisma, deps, actor)).listings.map((row) => row.slug).sort()
        let checks = 0
        type CanRead = typeof deps.canReadAgentDocumentsHome
        const counted = { ...deps, canReadAgentDocumentsHome: async (...args: Parameters<CanRead>) => {
          checks += 1
          return deps.canReadAgentDocumentsHome(...args)
        } }
        const walked: string[] = []
        let cursor: string | undefined
        for (let guard = 0; guard < 20; guard++) {
          checks = 0
          const page = await listMyListingsPage(prisma, counted, actor, { limit: 2, ...(cursor ? { cursor } : {}) })
          assert.ok(page.data.length <= 2, `${label}: a page holds at most its limit`)
          assert.ok(checks <= 2, `${label}: the manage decision runs only for the page's rows (${checks})`)
          walked.push(...page.data.map((row) => row.slug))
          if (!page.meta.nextCursor) break
          cursor = page.meta.nextCursor
        }
        assert.equal(new Set(walked).size, walked.length, `${label}: no listing twice`)
        assert.deepEqual([...walked].sort(), everything, `${label}: the pages are exactly Yours`)
      }

      // The publish picker: its search in the database, the first page and the total.
      const all = await listPublishableAgents(prisma, deps, asOwner)
      const offered = all.agents.filter((agent) => agent.notPublishableReason !== 'built_in')
      const first = await listPublishableAgents(prisma, deps, asOwner, { limit: 2 })
      assert.equal(first.agents.length, 2)
      assert.equal(first.total, offered.length, 'the total counts every agent it would offer')
      assert.ok(first.agents.every((agent) => agent.notPublishableReason !== 'built_in'), 'never a built-in agent')
      const steward = await listPublishableAgents(prisma, deps, asOwner, { limit: 25, q: 'stew' })
      assert.deepEqual(steward.agents.map((agent) => agent.name), ['Steward'])
      assert.equal((await listPublishableAgents(prisma, deps, asOwner, { limit: 25, q: '%' })).total, 0,
        'a wildcard is matched as itself')
    } finally {
      await cleanup()
    }
  })
})
