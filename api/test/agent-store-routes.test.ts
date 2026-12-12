import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  AgentInstallPlanSchema,
  AgentListingDetailSchema,
  AgentListingItemTextSchema,
  AgentListingItemsResponseSchema,
  AgentStoreListResponseSchema,
  AgentStoreMineResponseSchema,
  AgentStorePublicationSchema,
  AgentStorePublishableAgentsResponseSchema,
  AgentStoreReviewListResponseSchema,
} from '@nessie/schemas'

import {
  createAgentStoreRouteHarness,
  JUDGE_REASON,
  ORIGINAL_TEXT,
  type AgentStoreRouteHarness,
} from './agent-store-fixture.js'

/**
 * The Agent Store's routes over a real database (docs/plans/2026-10-05-agent-
 * store/05-delivery.md, rows 3 and 4): a listing a reader may not see answers
 * 404 on every route that names it, and no catalogue response carries an
 * original text, the source agent, the person who made the listing, another
 * organisation's id or a judge's reason. Every response is parsed with its
 * contract schema here as well as in the route.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withHarness = async (run: (harness: AgentStoreRouteHarness) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const harness = await createAgentStoreRouteHarness(prisma)
  try {
    await run(harness)
  } finally {
    await harness.close()
    await prisma.$disconnect()
  }
}

const get = async (harness: AgentStoreRouteHarness, url: string) => {
  const response = await harness.app.inject({ method: 'GET', url })
  return { body: response.json() as { data?: unknown; error?: { code: string } }, status: response.statusCode }
}

const INSTALL_BODY = {
  apps: [], include: { checklists: true, documents: true, learned: true, schedules: true },
  modelSubscriptionId: null, modelTier: 'medium', name: 'Mine', tools: [], visibility: 'team',
}

dbTest('a listing the reader may not see answers 404 on every route that names it', async () => {
  await withHarness(async (harness) => {
    const cases: Array<[Parameters<AgentStoreRouteHarness['as']>[0], { listing: { slug: string }; itemId: string }]> = [
      ['sibling', harness.listings.team],
      ['stranger', harness.listings.organization],
    ]
    for (const [person, { itemId, listing }] of cases) {
      harness.as(person)
      const base = `/api/v1/agents/agent-store/listings/${listing.slug}`
      for (const url of [base, `${base}/items`, `${base}/items/${itemId}`, `${base}/avatar`, `${base}/install-plan`]) {
        const { body, status } = await get(harness, url)
        assert.deepEqual([status, body.error?.code], [404, 'AGENT_STORE_LISTING_NOT_FOUND'], `${person}: GET ${url}`)
      }
      const install = await harness.app.inject({ method: 'POST', payload: INSTALL_BODY, url: `${base}/install` })
      assert.deepEqual([install.statusCode, install.json().error?.code], [404, 'AGENT_STORE_LISTING_NOT_FOUND'],
        `${person}: install`)
    }
  })
})

dbTest('no catalogue response carries an original, the source, the creator, another organisation or a reason', async () => {
  await withHarness(async (harness) => {
    harness.as('stranger')
    const { itemId, listing } = harness.listings.everyone
    const base = `/api/v1/agents/agent-store/listings/${listing.slug}`
    const reads: Array<[string, { parse: (value: unknown) => unknown }]> = [
      ['/api/v1/agents/agent-store/listings', AgentStoreListResponseSchema],
      [`/api/v1/agents/agent-store/listings?query=${encodeURIComponent('Refund')}`, AgentStoreListResponseSchema],
      [base, AgentListingDetailSchema],
      [`${base}/items`, AgentListingItemsResponseSchema],
      [`${base}/items/${itemId}`, AgentListingItemTextSchema],
      [`${base}/install-plan`, AgentInstallPlanSchema],
      ['/api/v1/agents/agent-store/mine', AgentStoreMineResponseSchema],
      ['/api/v1/agents/agent-store/publishable-agents', AgentStorePublishableAgentsResponseSchema],
    ]
    const forbidden = [ORIGINAL_TEXT, JUDGE_REASON, harness.ids.steward, harness.people.owner.id, harness.ids.organizationId]
    for (const [url, schema] of reads) {
      const { body, status } = await get(harness, url)
      assert.equal(status, 200, url)
      schema.parse(body.data)
      const serialised = JSON.stringify(body)
      for (const value of forbidden) assert.equal(serialised.includes(value), false, `${url} carries ${value}`)
    }
    const detail = AgentListingDetailSchema.parse((await get(harness, base)).body.data)
    assert.deepEqual(detail.checks.kept.map((kept) => [kept.itemId, kept.detector]), [[itemId, 'intent.override']],
      'a kept finding is named by its item, never with the model’s reason')
  })
})

dbTest('an agent’s store read and the review queue answer to who is asking', async () => {
  await withHarness(async (harness) => {
    harness.as('owner')
    const store = await get(harness, `/api/v1/agents/${harness.ids.steward}/store`)
    assert.equal(store.status, 200)
    const publication = AgentStorePublicationSchema.parse(store.body.data)
    assert.equal(publication.listing?.slug, harness.listings.team.listing.slug)
    assert.equal(publication.origin, null, 'an agent nobody added from the store')

    harness.as('sibling')
    const elsewhere = await get(harness, `/api/v1/agents/${harness.ids.steward}/store`)
    assert.deepEqual([elsewhere.status, elsewhere.body.error?.code], [404, 'AGENT_NOT_FOUND'], 'an agent of another team')

    harness.as('admin')
    const refused = await get(harness, '/api/v1/agents/agent-store/review')
    assert.equal(refused.status, 403, 'an organisation admin is no reviewer')
    harness.as('reviewer')
    const queue = await get(harness, '/api/v1/agents/agent-store/review?status=decided')
    assert.equal(queue.status, 200)
    AgentStoreReviewListResponseSchema.parse(queue.body.data)
  })
})
