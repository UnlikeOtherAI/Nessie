import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { DEFAULT_SALES_STAGES, type CommsOverviewLifecycle } from '@nessie/schemas'

import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'
import { CustomerProviderError } from '@nessie/team-admin'

import {
  actorFor,
  crmRecord,
  ORIGIN,
  seedContacts,
  stubCrm,
  TEST_EMBEDDING_MODEL,
  type ContactsSeed,
  type StubCrm,
} from './comms-contacts-fixture.js'

/**
 * The Inbox row's unread count and lifecycle stage, and the stage as an Inbox
 * filter and menu count (docs/plans/2026-09-28-comms/inbox.md §2, §6), against
 * Postgres with a stub CRM.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => prisma.$disconnect())

const STAGES = [
  { key: 'lead', label: 'Lead', count: 0 },
  { key: 'customer', label: 'Customer', count: 0 },
]

type Row = { id: string; unreadCount: number; lifecycle: { key: string; label: string } | null }

/** The parts of the answers these tests read. */
type Body = {
  data: {
    conversations: Row[]
    conversation: Row
    state: string
    stages: Array<{ key: string; count: number }>
  }
  error: { code: string }
}

type Inbox = {
  seed: ContactsSeed
  crm: StubCrm
  as: (userId: string) => void
  get: (url: string) => Promise<{ status: number; body: Body }>
}

const withInbox = async (run: (inbox: Inbox) => Promise<void>, options: {
  legacyCrmStages?: boolean; beforeAssignees?: () => Promise<void>; onStages?: () => void
} = {}) => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const app = Fastify()
  let current = actorFor(seed.organizationId, seed.manager.id)
  const deps = {
    prisma: prisma.$extends({ query: { user: { async findMany({ args, query }) {
      await options.beforeAssignees?.()
      return query(args)
    } } } }),
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true,
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    sharedModelClient: { embeddingModel: TEST_EMBEDDING_MODEL },
  } as unknown as RouteDeps
  // The team's CRM lists its stages as the Dashboard reads them.
  const lifecycle = async (): Promise<CommsOverviewLifecycle> => {
    options.onStages?.()
    return { state: 'ready', teamId: seed.teamA, provider: 'hubspot', stages: STAGES, total: 0 }
  }
  registerCustomerCommsConversationRoutes(app, deps, null, {
    stages: lifecycle, resolveProvider: async () => crm.provider,
  })
  try {
    if (options.legacyCrmStages) {
      await prisma.team.update({ where: { id: seed.teamA }, data: { salesLifecycleReadyAt: null } })
    }
    await run({
      seed,
      crm,
      as: (userId) => { current = actorFor(seed.organizationId, userId) },
      get: async (url) => {
        const response = await app.inject({ method: 'GET', url })
        return { status: response.statusCode, body: response.json() as Body }
      },
    })
  } finally {
    await app.close()
    await seed.cleanup()
  }
}

dbTest('before rollout, CRM stage metadata starts while independent assignee enrichment is held', async () => {
  let stageStarted: () => void = () => undefined
  const stages = new Promise<void>((resolve) => { stageStarted = resolve })
  await withInbox(async ({ seed, get }) => {
    const heard = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'parallel@example.test' })
    const response = await get('/api/comms/conversations?view=all')
    assert.equal(response.status, 200, JSON.stringify(response.body))
    assert.ok(response.body.data.conversations.some((row) => row.id === heard.conversationId))
  }, {
    legacyCrmStages: true,
    onStages: stageStarted,
    beforeAssignees: async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([stages, new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Stage metadata waited for unrelated assignee enrichment')), 5_000)
        })])
      } finally { clearTimeout(timeout) }
    },
  })
})

const message = (conversationId: string, kind: 'inbound' | 'outbound' | 'note', createdAt: Date, extra = {}) =>
  prisma.commsMessage.create({ data: {
    conversationId, kind, body: `${kind} at ${createdAt.toISOString()}`, occurredAt: createdAt, createdAt, ...extra,
  } })

const rowsOf = (body: Body) =>
  new Map(body.data.conversations.map((row) => [row.id, row]))

dbTest('a row counts the customer messages this person has not read, and opening it reads them', async () => {
  await withInbox(async ({ seed, as, get }) => {
    const ada = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    const start = Date.now() - 60_000
    for (const offset of [0, 1_000, 2_000]) await message(ada.conversationId, 'inbound', new Date(start + offset))
    await message(ada.conversationId, 'outbound', new Date(start + 3_000))
    await message(ada.conversationId, 'note', new Date(start + 4_000))
    await message(ada.conversationId, 'inbound', new Date(start + 5_000), { providerDeletedAt: new Date() })

    const unread = async () => rowsOf((await get('/api/comms/conversations?view=all')).body).get(ada.conversationId)
    assert.equal((await unread())?.unreadCount, 3, 'never opened: every customer message, not a note, reply or unsent one')
    assert.equal((await unread())?.unreadCount, 3, 'reading the list reads no conversation')

    const opened = await get(`/api/comms/conversations/${ada.conversationId}`)
    assert.equal(opened.status, 200, JSON.stringify(opened.body))
    assert.equal(opened.body.data.conversation.unreadCount, 0, 'the open conversation answers read')
    assert.equal((await unread())?.unreadCount, 0, 'and its row says so')

    as(seed.responder.id)
    assert.equal((await unread())?.unreadCount, 3, 'one person reading it is not another')

    as(seed.manager.id)
    await message(ada.conversationId, 'inbound', new Date())
    assert.equal((await unread())?.unreadCount, 1, 'a message that arrives after the open is unread')

    // The marker never moves back: an open answered late leaves a later one standing.
    const ahead = new Date(Date.now() + 3_600_000)
    await prisma.userReadState.update({
      where: {
        scopeKind_scopeId_actorId: {
          scopeKind: 'comms_conversation',
          scopeId: ada.conversationId,
          actorId: seed.manager.id,
        },
      },
      data: { lastReadAt: ahead },
    })
    await get(`/api/comms/conversations/${ada.conversationId}`)
    const marker = await prisma.userReadState.findUniqueOrThrow({
      where: {
        scopeKind_scopeId_actorId: {
          scopeKind: 'comms_conversation',
          scopeId: ada.conversationId,
          actorId: seed.manager.id,
        },
      },
    })
    assert.equal(marker.lastReadAt?.toISOString(), ahead.toISOString())
  })
})

dbTest('before rollout, a row carries its contact’s CRM stage and nothing without one', async () => {
  await withInbox(async ({ seed, crm, get }) => {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const ada = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    const bo = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000010', profileName: 'Bo' })
    const cy = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'cy@example.test' })
    const di = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'di@example.test' })
    crm.records.set('hs-ada', crmRecord('hubspot', 'hs-ada', { displayName: 'Ada Lovelace', lifecycle: 'customer' }))
    crm.records.set('hs-cy', crmRecord('hubspot', 'hs-cy', { displayName: 'Cy', lifecycle: 'evangelist' }))
    crm.records.set('hs-di', crmRecord('hubspot', 'hs-di', { displayName: 'Di', lifecycle: 'lead' }))
    crm.hidden.add('hs-di')
    await seed.link(ada.contactId, authority.id, 'hs-ada')
    await seed.link(cy.contactId, authority.id, 'hs-cy')
    await seed.link(di.contactId, authority.id, 'hs-di')

    const listed = await get('/api/comms/conversations?view=all')
    assert.equal(listed.status, 200, JSON.stringify(listed.body))
    const rows = rowsOf(listed.body)
    assert.deepEqual(rows.get(ada.conversationId)?.lifecycle, { key: 'customer', label: 'Customer' })
    assert.equal(rows.get(bo.conversationId)?.lifecycle, null, 'no record, no stage')
    assert.equal(rows.get(cy.conversationId)?.lifecycle, null, 'a stage the team’s CRM does not list')
    assert.equal(rows.get(di.conversationId)?.lifecycle, null, 'a record the viewer may not read')
    const gets = crm.calls.filter((call) => call.method === 'get').length
    assert.equal(gets, 3, 'each linked record is read once for the page')

    const opened = await get(`/api/comms/conversations/${ada.conversationId}`)
    assert.deepEqual(opened.body.data.conversation.lifecycle, { key: 'customer', label: 'Customer' })
  }, { legacyCrmStages: true })
})

dbTest('a new team sees its sales stage in both the Inbox row and the open conversation', async () => {
  await withInbox(async ({ seed, crm, get }) => {
    const ada = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    const authority = await seed.authority(seed.teamA, 'hubspot')
    crm.records.set('hs-ada', crmRecord('hubspot', 'hs-ada', { displayName: 'Ada', lifecycle: 'customer' }))
    await seed.link(ada.contactId, authority.id, 'hs-ada')
    const { key, label, color, mark } = DEFAULT_SALES_STAGES.find(stage => stage.key === 'uncontacted')!
    const expected = { key, label, color, mark }
    for (const filter of ['', '&lifecycle=uncontacted']) {
      const listed = await get('/api/comms/conversations?view=all' + filter)
      assert.equal(listed.status, 200)
      assert.deepEqual(rowsOf(listed.body).get(ada.conversationId)?.lifecycle, expected)
    }
    const opened = await get(`/api/comms/conversations/${ada.conversationId}`)
    assert.equal(opened.status, 200)
    assert.deepEqual(opened.body.data.conversation.lifecycle, expected)
  }, { onStages: () => assert.fail('A team using sales stages should not need CRM stage metadata') })
})

dbTest('a stage narrows the Inbox inside the team, and its menu count is the rows it opens', async () => {
  await withInbox(async ({ seed, crm, get }) => {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const ada = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    const again = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    const bo = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000011', profileName: 'Bo' })
    const cy = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'cy@example.test' })
    const closed = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'ada@example.test' })
    await prisma.commsConversation.update({ where: { id: closed.conversationId }, data: { state: 'resolved' } })
    // The other team's customer in the same stage is never this team's row.
    const elsewhere = await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'ada@example.test' })
    const salesAuthority = await seed.authority(seed.teamB, 'hubspot')
    crm.records.set('hs-ada', crmRecord('hubspot', 'hs-ada', { displayName: 'Ada', lifecycle: 'customer' }))
    crm.records.set('hs-bo', crmRecord('hubspot', 'hs-bo', { displayName: 'Bo', lifecycle: 'lead' }))
    await seed.link(ada.contactId, authority.id, 'hs-ada')
    await seed.link(bo.contactId, authority.id, 'hs-bo')
    await seed.link(elsewhere.contactId, salesAuthority.id, 'hs-ada')
    assert.equal(again.contactId, ada.contactId, 'one address, one contact')

    const ids = async (query: string) => {
      const response = await get(`/api/comms/conversations?view=all&state=open${query}`)
      assert.equal(response.status, 200, JSON.stringify(response.body))
      return response.body.data.conversations.map((row) => row.id).sort()
    }
    assert.deepEqual(await ids('&stage=customer'), [ada.conversationId, again.conversationId].sort())
    assert.deepEqual(await ids('&stage=lead'), [bo.conversationId])
    assert.deepEqual(await ids('&stage=former'), [])
    assert.ok(!(await ids('')).includes(elsewhere.conversationId))
    assert.ok((await ids('')).includes(cy.conversationId), 'without a stage nothing is narrowed')

    const counted = await get('/api/comms/conversations/stage-counts')
    assert.equal(counted.status, 200, JSON.stringify(counted.body))
    assert.equal(counted.body.data.state, 'ready')
    assert.deepEqual(
      Object.fromEntries(counted.body.data.stages.map((stage) => [stage.key, stage.count])),
      { customer: 2, lead: 1 },
      'open conversations only, as the stage rows open them',
    )

    crm.provider.get = async () => { throw new CustomerProviderError('UNAVAILABLE', 'down') }
    crm.records.clear()
    const fresh = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'eve@example.test' })
    crm.records.set('hs-eve', crmRecord('hubspot', 'hs-eve', { displayName: 'Eve', lifecycle: 'lead' }))
    await seed.link(fresh.contactId, authority.id, 'hs-eve')
    const refused = await get('/api/comms/conversations?view=all&stage=lead')
    assert.equal(refused.status, 503, 'a stage the CRM could not read is not an empty stage')
    assert.equal(refused.body.error.code, 'CRM_UNAVAILABLE')
    assert.deepEqual((await get('/api/comms/conversations/stage-counts')).body.data, { state: 'unavailable' })
  })
})
