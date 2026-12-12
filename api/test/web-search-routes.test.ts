import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { WebSearchResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { fetchWebSearchPage } from '../../admin/src/facades/web-search/request.js'
import { createApiClient } from '../../packages/client-core/src/api-client.js'
import { CreateThreadMessageBodySchema } from '../src/contracts/messaging.js'
import { admitInvestigation, InvestigationRefused } from '../src/routes/message-investigation.js'
import { registerWebSearchRoutes } from '../src/routes/web-search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * `POST /api/v1/integrations/web-search` is the only door a person searches the web through,
 * so what these tests pin is who the search is signed as and what happens on a
 * deployment that has no Ledger: a card's pager must never turn into an
 * unattributed call or a silent 500.
 */

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

const SERPER_BODY = {
  relatedSearches: [{ query: 'loch depth' }],
  organic: [
    { title: 'First', link: 'https://example.com/one', snippet: 'A snippet.' },
  ],
}

const buildApp = async (options: {
  configured?: boolean; overrides?: Partial<RouteDeps>; providerBody?: () => typeof SERPER_BODY
} = {}) => {
  const signed: Array<Record<string, unknown>> = []
  const requests: Array<{ url: string; body: unknown }> = []
  const prisma = {
    budget: { findMany: async () => [] },
  } as unknown as PrismaClient

  const app = Fastify()
  const deps = {
    prisma,
    ledgerIdentity: options.configured === false
      ? null
      : {
        requestHeaders: async (attribution: Record<string, unknown>) => {
          signed.push(attribution)
          return { 'X-Nessie-Context': 'signed-nessie-context' }
        },
      },
    requireActorContext: () => ({
      actionContext: { requestId: 'request-1' },
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId, teamId },
    }),
    ...options.overrides,
  } as unknown as RouteDeps
  registerWebSearchRoutes(app, deps)
  await app.ready()

  const realFetch = globalThis.fetch
  const baseUrl = 'https://nessie.example.test'
  globalThis.fetch = (async (url: unknown, init: RequestInit) => {
    const target = new URL(String(url))
    if (target.origin === baseUrl) {
      assert.equal(init.method, 'POST')
      const response = await app.inject({ method: 'POST', url: target.pathname + target.search,
        headers: Object.fromEntries(new Headers(init.headers)), payload: String(init.body) })
      return new Response(response.body, { status: response.statusCode, headers: { 'content-type': 'application/json' } })
    }
    requests.push({ url: String(url), body: JSON.parse(String(init.body)) })
    return new Response(JSON.stringify(options.providerBody?.() ?? SERPER_BODY), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch

  return {
    app,
    client: createApiClient({ baseUrl, token: 'fixture' }),
    deps,
    requests,
    signed,
    close: async () => {
      globalThis.fetch = realFetch
      await app.close()
    },
  }
}

const withLedgerEnv = <T>(work: () => Promise<T>): Promise<T> => {
  const previous = { ...process.env }
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  process.env.LEDGER_PROXY_TOKEN = 'lk_nessie_test'
  return work().finally(() => {
    process.env = previous
  })
}

test('a page is fetched through Ledger and answered as a card', async () => {
  await withLedgerEnv(async () => {
    const harness = await buildApp()
    try {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/v1/integrations/web-search',
        payload: { query: 'loch ness', page: 3, count: 5 },
      })

      assert.equal(response.statusCode, 200, response.body)
      const card = JSON.parse(response.body)
      assert.equal(card.data, undefined)
      assert.equal(card.schemaVersion, 1)
      assert.equal(card.page, 3)
      assert.equal(card.provider, 'serper')
      assert.equal(card.results[0].url, 'https://example.com/one')
      assert.equal(card.pageReceipts, undefined)

      assert.deepEqual(harness.requests, [{
        url: 'https://ledger.example/v1/serper/search',
        body: { q: 'loch ness', num: 5, page: 3 },
      }])
      // The person who clicked is who the search is signed as — not the agent
      // that posted the card, which is not running any more.
      assert.equal(harness.signed[0]?.userId, userId)
      assert.equal(harness.signed[0]?.organizationId, organizationId)
      assert.equal(harness.signed[0]?.systemComponent, 'web-search')
    } finally {
      await harness.close()
    }
  })
})

test('a deployment with no Ledger says so instead of failing obscurely', async () => {
  await withLedgerEnv(async () => {
    const harness = await buildApp({ configured: false })
    try {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/v1/integrations/web-search',
        payload: { query: 'loch ness' },
      })

      assert.equal(response.statusCode, 503)
      assert.equal(JSON.parse(response.body).error.code, 'WEB_SEARCH_UNCONFIGURED')
      assert.equal(harness.requests.length, 0)
    } finally {
      await harness.close()
    }
  })
})

test('a paged question admits exactly the displayed row with no additional Ledger request', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-22T12:00:00Z') })
  const source = {
    threadId: '00000000-0000-4000-8000-000000000004', messageId: '00000000-0000-4000-8000-000000000005',
  }
  const channelId = '00000000-0000-4000-8000-000000000006'
  const otherId = '00000000-0000-4000-8000-000000000007'
  const posted = { schemaVersion: 1, provider: 'serper', query: 'loch ness', page: 1, count: 1,
    results: [{ position: 1, title: 'Posted', url: 'https://example.org/posted' }], related: ['weather'], hasMore: true }
  const viewer = { actionContext: { requestId: 'request-1' },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] }, tenant: { organizationId, teamId } }
  const context = () => viewer as AuthorizedActionContext
  let readable = true
  let threadReadable = true
  const prisma = {
    budget: { findMany: async () => [] },
    thread: { findFirst: async () => threadReadable ? { channel: { id: channelId }, emailConversation: null } : null },
    message: { findFirst: async () => readable ? {
      id: source.messageId, role: 'assistant', rootMessageId: null, metadata: { webSearch: posted },
    } : null },
  } as unknown as PrismaClient

  await withLedgerEnv(async () => {
    let providerBody = SERPER_BODY
    const harness = await buildApp({ providerBody: () => providerBody,
      overrides: { authSecret: 'test-page-receipt-key', prisma, requireActorContext: context } })
    const askApp = Fastify()
    askApp.post<{ Params: { threadId: string } }>('/:threadId', async (request, reply) => {
      const { investigation, pagedEvidence, rootMessageId } = CreateThreadMessageBodySchema.parse(request.body)
      try {
        return await admitInvestigation(harness.deps, context(), { threadId: request.params.threadId, channelId,
          selection: investigation!, rootMessageId, pagedEvidence }, reply)
      } catch (error) {
        if (error instanceof InvestigationRefused) return reply
        throw error
      }
    })
    const fetchPage = (page: number, query = posted.query, navigationReceipt?: string) => harness.app.inject({
      method: 'POST', url: '/api/v1/integrations/web-search', payload: { page, query, count: posted.count, source: { ...source, navigationReceipt } },
    })
    try {
      threadReadable = false
      assert.equal((await fetchPage(2)).statusCode, 409)
      threadReadable = true
      assert.equal((await fetchPage(2, 'unrelated query')).statusCode, 409)
      assert.equal((await fetchPage(3)).statusCode, 409)
      assert.equal(harness.requests.length, 0)

      const page = await fetchWebSearchPage(harness.client, {
        query: posted.query, count: posted.count, page: 2, source,
      })
      assert.equal(page.page, 2)
      assert.equal(harness.requests.length, 1)
      const result = page.results[0]!
      const receipt = page.pageReceipts!.results[0]!
      const selection = { kind: 'search', messageId: source.messageId, query: page.query, page: page.page, url: result.url }
      const body = { content: 'Why?', rootMessageId: source.messageId, investigation: selection, pagedEvidence: { result, receipt } }
      const ask = (overrides = {}, threadId = source.threadId) => askApp.inject({
        method: 'POST', url: '/' + threadId, payload: { ...body, ...overrides },
      })
      const accepted = await ask()
      assert.equal(accepted.statusCode, 200, accepted.body)
      assert.deepEqual(accepted.json(), { selection, pagedResult: result })
      for (const change of [{ messageId: otherId }, { page: 3 }, { query: 'weather' }, { url: 'https://example.org/other' }]) {
        assert.equal((await ask({ investigation: { ...selection, ...change } })).statusCode, 409)
      }
      assert.equal((await ask({}, otherId)).statusCode, 409)
      assert.equal((await ask({ pagedEvidence: undefined })).statusCode, 409)
      assert.equal((await ask({ pagedEvidence: { receipt, result: { ...result, snippet: 'Changed' } } })).statusCode, 409)
      const forged = receipt.slice(0, -1) + (receipt.endsWith('a') ? 'b' : 'a')
      assert.equal((await ask({ pagedEvidence: { result, receipt: forged } })).statusCode, 409)
      viewer.actor.actorId = otherId
      assert.equal((await ask()).statusCode, 409)
      viewer.actor.actorId = userId
      viewer.tenant.teamId = otherId
      assert.equal((await ask()).statusCode, 409)
      viewer.tenant.teamId = teamId
      viewer.tenant.organizationId = otherId
      assert.equal((await ask()).statusCode, 409)
      viewer.tenant.organizationId = organizationId
      readable = false
      assert.equal((await ask()).statusCode, 409)
      readable = true
      posted.hasMore = false
      assert.equal((await ask()).statusCode, 409)
      posted.hasMore = true
      assert.equal(harness.requests.length, 1)

      const next = page.pageReceipts!.navigation.find(item => item.page === 3)!
      assert.equal((await fetchPage(3, 'weather', next.receipt)).statusCode, 409)
      assert.equal((await fetchPage(3, posted.query, receipt)).statusCode, 409)
      assert.equal((await fetchPage(3, posted.query, next.receipt)).statusCode, 200)
      const related = page.pageReceipts!.navigation.find(item => item.query === 'loch depth')!
      assert.equal((await fetchPage(1, related.query)).statusCode, 409)
      const relatedPage = WebSearchResponseSchema.parse((await fetchPage(1, related.query, related.receipt)).json())
      const refreshEvidence = { result: relatedPage.results[0]!, receipt: relatedPage.pageReceipts!.results[0]! }
      const refresh = (query = related.query) => harness.app.inject({ method: 'POST', url: '/api/v1/integrations/web-search',
        payload: { count: posted.count, page: relatedPage.page, query, source: { ...source, refreshEvidence } } })
      t.mock.timers.tick(15 * 60 * 1000)
      const expired = await ask()
      assert.equal(expired.statusCode, 409)
      assert.equal(expired.json().error.code, 'SEARCH_EVIDENCE_EXPIRED')
      assert.equal((await ask({ pagedEvidence: { result, receipt: forged } })).json().error.code, 'EVIDENCE_UNAVAILABLE')
      assert.equal((await fetchPage(3, posted.query, next.receipt)).statusCode, 409)
      assert.equal((await refresh('different query')).statusCode, 409)
      viewer.tenant.teamId = otherId
      assert.equal((await refresh()).statusCode, 409)
      viewer.tenant.teamId = teamId
      readable = false
      assert.equal((await refresh()).statusCode, 409)
      readable = true
      assert.equal(harness.requests.length, 3)

      providerBody = { ...SERPER_BODY, organic: [{ ...SERPER_BODY.organic[0]!, snippet: 'Revised excerpt' }] }
      const updated = await fetchWebSearchPage(harness.client, { query: related.query, count: posted.count,
        page: relatedPage.page, source: { ...source, refreshEvidence } })
      const updatedSelection = { ...selection, query: related.query, page: relatedPage.page }
      const pagedEvidence = { result: updated.results[0]!, receipt: updated.pageReceipts!.results[0]! }
      assert.equal(pagedEvidence.result.snippet, 'Revised excerpt')
      assert.deepEqual((await ask({ investigation: updatedSelection, pagedEvidence })).json(), {
        selection: updatedSelection, pagedResult: pagedEvidence.result,
      })
      assert.equal(harness.requests.length, 4)
      providerBody = { ...SERPER_BODY, organic: [] }
      const empty = WebSearchResponseSchema.parse((await refresh()).json())
      assert.deepEqual(empty.pageReceipts!.results, [])
      assert.equal((await ask({ investigation: updatedSelection, pagedEvidence: refreshEvidence })).json().error.code, 'SEARCH_EVIDENCE_EXPIRED')
      assert.equal(harness.requests.length, 5)
    } finally {
      await askApp.close()
      await harness.close()
    }
  })
})

test('an empty query is refused before anything is spent', async () => {
  await withLedgerEnv(async () => {
    const harness = await buildApp()
    try {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/v1/integrations/web-search',
        payload: { query: '   ' },
      })

      assert.equal(response.statusCode, 400)
      assert.equal(harness.requests.length, 0)
    } finally {
      await harness.close()
    }
  })
})
