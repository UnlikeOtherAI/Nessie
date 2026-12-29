import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { registerOutboxPixelRoute } from '../src/routes/newsletter-public.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { outboxTrackingSettings } from '../src/services/comms/outbox-tracking.js'
import Fastify from 'fastify'
import {
  OutboxItemListSchema,
  OutboxItemSchema,
  OutboxSendBackMessageMetadataSchema,
  OutboxSummarySchema,
  type OutboxItem,
} from '@nessie/schemas'
import { claimOutboxItemForSend, createLivePersonDisplayResolver, prepareOutboxItems } from '@nessie/team-admin'

import { registerCommsOutboxRoutes } from '../src/routes/comms/outbox.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actorFor, ORIGIN, seedContacts } from './comms-contacts-fixture.js'

/*
 * Clients › Outbox's routes against the database
 * (docs/standards/clients-outbox.md → "API"): every read is the selected
 * team's and the reader's own; every answer names its revision; a send that
 * did not leave comes back to review saying why; a schedule captures the
 * sender and queues its moment; a note sent back is the person's own message
 * under the request's card and wakes only the agent that prepared it.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const ROOT = '/api/v1/comms/outbox'

const world = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  await prisma.commsEndpoint.updateMany({ where: { organizationId: seed.organizationId }, data: { status: 'active' } })
  const agent = await prisma.agent.create({ data: { name: 'Rush Sales', organizationId: seed.organizationId,
    role: 'Sales' } })
  const app = Fastify()
  let current = actorFor(seed.organizationId, seed.manager.id)
  const published: unknown[] = []
  const deps = {
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local' },
    buildChannelRealtimeScopes: () => [],
    realtimeHub: { publishWs: async (_scopes: unknown, event: unknown) => { published.push(event) } },
  } as unknown as RouteDeps
  registerCommsOutboxRoutes(app, deps, null)
  registerOutboxPixelRoute(app, prisma)
  t.after(async () => {
    await app.close()
    const items = await prisma.outboxItem.findMany({ where: { organizationId: seed.organizationId },
      select: { id: true } })
    if (items.length > 0) {
      await prisma.queueJob.deleteMany({ where: { OR: items.map((item) => ({
        idempotencyKey: { startsWith: `outbox-send:${item.id}` } })) } })
    }
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE idempotency_key LIKE 'orchestrate:outbox:%'
      AND payload->'actorContext'->'tenant'->>'organizationId' = ${seed.organizationId}`)
    await prisma.agent.deleteMany({ where: { organizationId: seed.organizationId } })
    await seed.cleanup()
    await prisma.$disconnect()
  })
  const prepare = async (addresses: string[], threadId: string | null = null) => prisma.$transaction((tx) =>
    prepareOutboxItems(tx, { agentId: agent.id, channel: 'email', endpointId: seed.endpoints.mail.id,
      messages: addresses.map((address) => ({ body: `Hi — a guest ale for ${address}?`, reason: 'A free house.',
        subject: 'A guest ale', to: { address, name: 'Sarah Mills' } })),
      now: new Date(), organizationId: seed.organizationId, request: { title: 'Pubs within ten miles' },
      requestedByUserId: seed.manager.id, runId: null, teamId: seed.teamA, threadId }))
  const get = (url: string) => app.inject({ method: 'GET', url })
  const send = (method: 'PATCH' | 'POST', url: string, payload?: object, origin = ORIGIN) =>
    app.inject({ method, url, headers: { origin }, ...(payload === undefined ? {} : { payload }) })
  const item = async (id: string): Promise<OutboxItem> =>
    OutboxItemSchema.parse((await get(`${ROOT}/items/${id}`)).json().data)
  return { agent, deps, as: (userId: string) => { current = actorFor(seed.organizationId, userId) }, get, item, prepare,
    prisma, published, seed, send }
}

databaseTest('the Outbox reads only the selected team’s items the reader may answer or asked for', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['sarah@crown.example', 'jo@bell.example'])
  const summary = OutboxSummarySchema.parse((await w.get(`${ROOT}/summary`)).json().data)
  assert.equal(summary.counts.to_review, 2)
  assert.deepEqual(summary.requests.map((request) => request.waiting), [2])
  const list = OutboxItemListSchema.parse((await w.get(`${ROOT}/items?view=to_review`)).json().data)
  assert.equal(list.items.length, 2)
  assert.ok(list.items.every((entry) => entry.canSend && entry.requestTitle === 'Pubs within ten miles'))
  w.as(w.seed.outsider.id)
  assert.equal((await w.get(`${ROOT}/items/${prepared.created[0]!.id}`)).statusCode, 404,
    'another team’s item answers as a missing one')
  assert.equal(OutboxSummarySchema.parse((await w.get(`${ROOT}/summary`)).json().data).counts.to_review, 0)
  assert.equal((await w.get(`${ROOT}/requests/${prepared.request.id}`)).statusCode, 404)
})

databaseTest('Mine narrows both Outbox rows and counts to my requests and assigned conversations', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['assigned@example.test', 'other@example.test'])
  const [assigned, unrelated] = prepared.created
  assert.ok(assigned && unrelated)
  const conversation = await w.prisma.commsConversation.create({ data: {
    organizationId: w.seed.organizationId, assignedUserId: w.seed.responder.id, topic: 'Assigned question', state: 'needs_reply',
    streams: { create: { stream: { create: { endpointId: w.seed.endpoints.mail.id,
      externalStreamId: randomUUID(), customerAddress: 'assigned@example.test' } } } },
  } })
  await w.prisma.outboxItem.update({ where: { id: assigned.id }, data: { conversationId: conversation.id } })
  const mine = async () => {
    const list = OutboxItemListSchema.parse((await w.get(`${ROOT}/items?mine=true`)).json().data)
    const summary = OutboxSummarySchema.parse((await w.get(`${ROOT}/summary?mine=true`)).json().data)
    assert.equal(summary.counts.to_review, list.items.length)
    return list.items.map((item) => item.id).sort()
  }
  assert.deepEqual(await mine(), [assigned.id, unrelated.id].sort())
  w.as(w.seed.responder.id)
  assert.deepEqual(await mine(), [assigned.id])
  w.as(w.seed.outsider.id)
  assert.deepEqual(await mine(), [])
})

databaseTest('an edit names its revision, and a send that did not leave comes back saying why', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['sarah@crown.example'])
  const id = prepared.created[0]!.id
  const edited = await w.send('PATCH', `${ROOT}/items/${id}`, { expectedRevision: 0,
    message: { body: 'Ahoj Sarah, ochutnávka?', subject: 'Pivo z Mill Lane' } })
  assert.equal(edited.statusCode, 200)
  assert.equal((await w.send('PATCH', `${ROOT}/items/${id}`, { expectedRevision: 0,
    message: { body: 'stale', subject: 'stale' } })).json().error.code, 'OUTBOX_REVISION_CONFLICT')
  // This server has no thread-token secret, so its mailboxes cannot send: nothing leaves.
  const sent = await w.send('POST', `${ROOT}/items/${id}/send`, { expectedRevision: 1,
    message: { body: 'Ahoj Sarah, ochutnávka?', subject: 'Pivo z Mill Lane' } })
  assert.equal(sent.statusCode, 409)
  assert.equal(sent.json().error.code, 'OUTBOX_SEND_FAILED')
  assert.equal(sent.json().error.details.failure, 'sender')
  const back = await w.item(id)
  assert.equal(back.status, 'to_review')
  assert.equal(back.failure?.code, 'sender')
  assert.equal(back.message.subject, 'Pivo z Mill Lane', 'the words the person sent with are kept')
  w.as(w.seed.outsider.id)
  assert.equal((await w.send('POST', `${ROOT}/items/${id}/send`, { expectedRevision: back.revision,
    message: { body: 'x', subject: 'x' } })).statusCode, 404)
})

databaseTest('a person without a grant reads what they asked for but cannot send it', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['sarah@crown.example'])
  await w.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: w.seed.endpoints.mail.id,
    userId: w.seed.manager.id } })
  const seen = await w.item(prepared.created[0]!.id)
  assert.equal(seen.canSend, false, 'the requester reads it')
  const refused = await w.send('POST', `${ROOT}/items/${seen.id}/schedule`, { expectedRevision: 0,
    message: seen.message, sendAt: new Date(Date.now() + 3_600_000).toISOString() })
  assert.equal(refused.json().error.code, 'OUTBOX_SENDER_UNAVAILABLE')
})

databaseTest('a note sent back is the person’s own message under the card, waking only the preparing agent',
  async (t) => {
    const w = await world(t)
    const project = await w.prisma.project.findFirstOrThrow({ where: { organizationId: w.seed.organizationId } })
    const room = await w.prisma.channel.create({ data: { label: 'sales', organizationId: w.seed.organizationId,
      projectId: project.id, slug: `sales-${w.agent.id.slice(0, 8)}`, teamId: w.seed.teamA, visibility: 'public' } })
    await w.prisma.channelMember.create({ data: { channelId: room.id, userId: w.seed.manager.id } })
    await w.prisma.agentBinding.create({ data: { agentId: w.agent.id, channelId: room.id } })
    const thread = await w.prisma.thread.create({ data: { channelId: room.id, title: 'Pubs' } })
    const card = await w.prisma.message.create({ data: { agentId: w.agent.id, content: 'Prepared messages',
      role: 'assistant', threadId: thread.id } })
    const prepared = await w.prepare(['sarah@crown.example', 'jo@bell.example'], thread.id)
    await w.prisma.outboxRequest.update({ where: { id: prepared.request.id }, data: { cardMessageId: card.id } })
    const unthreaded = await w.prepare(['priya@redlion.example'])
    const [first] = prepared.created

    const refused = await w.send('POST', `${ROOT}/items/${unthreaded.created[0]!.id}/send-back`,
      { everyWaiting: false, expectedRevision: 0, note: 'Shorter, please.' })
    assert.equal(refused.json().error.code, 'OUTBOX_NOT_ANSWERABLE')
    assert.equal(refused.json().error.details.reason, 'conversation')

    const answered = await w.send('POST', `${ROOT}/items/${first!.id}/send-back`,
      { everyWaiting: true, expectedRevision: 0, note: 'Neuvádějte cenu, pozvěte je na ochutnávku.' })
    assert.equal(answered.statusCode, 200, answered.body)
    assert.equal(OutboxItemSchema.parse(answered.json().data).status, 'with_agent')
    assert.equal((await w.item(prepared.created[1]!.id)).status, 'with_agent', 'every waiting message went back')
    const note = await w.prisma.message.findFirstOrThrow({ where: { threadId: thread.id, rootMessageId: card.id } })
    assert.equal(note.userId, w.seed.manager.id)
    assert.match(note.content,
      /Sent back from the Outbox: 2 messages for “Pubs within ten miles”\.\n\nNeuvádějte cenu/u)
    const metadata = OutboxSendBackMessageMetadataSchema.parse(note.metadata)
    assert.deepEqual([...metadata.outboxSendBack.itemIds].sort(), prepared.created.map((row) => row.id).sort())
    const marked = await w.prisma.outboxItem.findMany({ where: { sentBackMessageId: note.id } })
    assert.equal(marked.length, 2, 'the note is recorded on every message it sent back, for the structural wake')
    const wake = await w.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `orchestrate:outbox:${note.id}` } })
    const offered = (wake.payload as { channelAgents: Array<{ id: string }> }).channelAgents.map((entry) => entry.id)
    assert.deepEqual(offered, [w.agent.id], 'only the agent that prepared them is woken')
  })

databaseTest('MCP and HTTP share tracking permissions, revision checks and permanent pixel revocation', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['pixel@example.test'])
  const id = prepared.created[0]!.id
  const actor = actorFor(w.seed.organizationId, w.seed.manager.id)
  const context = { actorContext: actor, prisma: w.prisma, scopes: ['clients_read', 'clients_write'],
    clients: { outreach: {}, trackingSettings: (a: typeof actor, enabled?: boolean) =>
      outboxTrackingSettings(w.deps, a, enabled) } } as unknown as McpToolContext
  const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
  const client = new Client({ name: 'outbox-tracking-test', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close() })
  assert.ok(nessieMcpTools().some(tool => tool.name === 'nessie_clients_outbox_tracking_set'))
  const call = async (suffix: string, input: Record<string, unknown>) => {
    const result = await client.callTool({ name: 'nessie_clients_outbox_' + suffix, arguments: input })
    return JSON.parse((result.content as { text: string }[])[0]!.text)
  }
  assert.deepEqual(await call('tracking_get', {}), { enabled: true, canManage: false })
  assert.equal((await w.send('PATCH', ROOT + '/tracking', { enabled: false })).statusCode, 403)
  assert.deepEqual(await call('update', { itemId: id, expectedRevision: 0, trackOpens: false }),
    { itemId: id, revision: 1, trackOpens: false, enabled: false })
  assert.equal((await w.item(id)).message.trackOpens, false)
  assert.equal((await call('update', { itemId: id, expectedRevision: 0, trackOpens: true }) as
    { code: string }).code, 'OUTBOX_REVISION_CONFLICT')
  await w.prisma.teamMember.updateMany({ where: { teamId: w.seed.teamA, userId: w.seed.manager.id },
    data: { role: 'admin' } })
  const token = randomUUID()
  const draft = await w.item(id)
  await w.prisma.$transaction((tx) => claimOutboxItemForSend(tx, { organizationId: w.seed.organizationId,
    teamId: w.seed.teamA, userId: w.seed.manager.id }, id, { expectedRevision: draft.revision,
    message: { ...draft.message, trackOpens: true } }))
  await w.prisma.outboxItem.update({ where: { id }, data: { pixelToken: token } })
  const pixel = '/api/outbox/open/' + token
  const [a, b] = await Promise.all([w.get(pixel), w.get(pixel)])
  assert.equal(a.statusCode, 200)
  assert.deepEqual(a.rawPayload, b.rawPayload)
  assert.ok((await w.item(id)).firstOpenedAt)
  assert.deepEqual(await call('tracking_set', { enabled: false }), { enabled: false, canManage: true })
  const off = await w.item(id)
  assert.equal(off.pixelIssued, false)
  assert.equal(off.firstOpenedAt, undefined)
  assert.equal((await w.send('PATCH', ROOT + '/tracking', { enabled: true })).statusCode, 200)
  assert.deepEqual((await w.get(pixel)).rawPayload, a.rawPayload)
  assert.equal((await w.item(id)).firstOpenedAt, undefined)
})

databaseTest('history pages share the parent read boundary and resolve authors when opened', async (t) => {
  const w = await world(t)
  const id = (await w.prepare(['history@example.test'])).created[0]!.id
  const path = ROOT + '/items/' + id
  const versions = path + '/versions'
  const save = (expectedRevision: number, body: string) => w.send('PATCH', path, {
    expectedRevision, message: { subject: 'Revision', body },
  })
  assert.deepEqual((await w.get(versions)).json().data.versions, [])
  assert.equal((await save(0, 'First human edit')).statusCode, 200)
  assert.equal((await save(1, 'Second human edit')).statusCode, 200)
  const page = (await w.get(versions)).json().data
  assert.deepEqual(page.versions.map((row: { version: number }) => row.version), [2, 1])
  assert.equal(page.versions[0].authorId, w.seed.manager.id)
  assert.equal(page.versions[0].authorName, w.seed.manager.displayName)
  assert.equal(page.versions[1].authorName, 'Rush Sales')
  assert.equal('body' in page.versions[0], false)
  assert.equal((await w.get(versions + '?before=2')).json().data.versions.length, 1)
  assert.equal((await w.get(versions + '/2')).json().data.body, 'First human edit')
  w.as(w.seed.outsider.id)
  assert.equal((await w.get(versions)).statusCode, 404)
  assert.equal((await w.get(versions + '/2')).statusCode, 404)
})

databaseTest('opening successive drafts accepts empty seen requests only from a permitted origin', async (t) => {
  const w = await world(t)
  const { created } = await w.prepare(['first@example.test', 'next@example.test'])
  const first = `${ROOT}/items/${created[0]!.id}`
  assert.equal((await w.send('POST', first + '/seen', {}, 'https://unrelated.example')).statusCode, 403)
  assert.equal((await w.send('POST', first + '/seen', [])).statusCode, 400)
  assert.equal((await w.send('PATCH', first, {})).statusCode, 400)
  assert.equal((await w.send('POST', first + '/send', {})).statusCode, 400)
  assert.equal((await w.send('POST', first + '/schedule', {})).statusCode, 400)
  assert.equal((await w.item(created[0]!.id)).seen, false)

  for (const { id } of created) {
    const before = await w.item(id)
    assert.equal(before.seen, false)
    const path = `${ROOT}/items/${id}/seen`
    // macOS and Windows webviews, then the JSON and bodyless forms from an allowed HTTPS origin.
    for (const [origin, payload] of [
      ['tauri://localhost', {}], ['http://tauri.localhost', {}], [ORIGIN, {}], [ORIGIN, undefined],
    ] as const) {
      const response = await w.send('POST', path, payload, origin)
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().data, { id, seen: true, contentVersion: before.contentVersion })
    }
    assert.deepEqual(await w.item(id), { ...before, seen: true })
  }
  const list = OutboxItemListSchema.parse((await w.get(`${ROOT}/items?view=to_review`)).json().data)
  assert.equal(list.items.length, 2)
  assert.ok(list.items.every(item => item.seen))
})

databaseTest('marking an Outbox item seen is per-user and resets on a newer agent revision', async (t) => {
  const w = await world(t)
  const id = (await w.prepare(['seen@example.test'])).created[0]!.id
  assert.equal((await w.item(id)).seen, false)
  const res = await w.send('POST', `${ROOT}/items/${id}/seen`, {})
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().data.seen, true)
  assert.equal((await w.item(id)).seen, true)
  // Another team member has not seen it yet
  w.as(w.seed.responder.id)
  assert.equal((await w.item(id)).seen, false)
  // Back to manager: a user edit preserves seen for the editor
  w.as(w.seed.manager.id)
  assert.equal((await w.send('PATCH', `${ROOT}/items/${id}`, {
    expectedRevision: 0, message: { subject: 'Edited', body: 'Edited body' },
  })).statusCode, 200)
  assert.equal((await w.item(id)).seen, true)
  // Simulating an agent rewrite bumps contentVersion past seenContentVersion -> seen resets to false
  await w.prisma.outboxItem.update({
    where: { id },
    data: { subject: 'Rewritten by agent', body: 'Fresh agent draft', rewrittenAt: new Date() },
  })
  assert.equal((await w.item(id)).seen, false)
  // Outsider cannot mark another team's item seen
  w.as(w.seed.outsider.id)
  assert.equal((await w.send('POST', `${ROOT}/items/${id}/seen`, {})).statusCode, 404)
})

databaseTest('send-all schedules eligible items with paced spacing and never sends items with_agent', async (t) => {
  const w = await world(t)
  const prepared = await w.prepare(['one@example.test', 'two@example.test', 'rewriting@example.test'])
  const third = prepared.created[2]
  assert.ok(third)
  // Put third item in with_agent so it must never be queued by send-all
  await w.prisma.outboxItem.update({ where: { id: third.id }, data: { status: 'with_agent' } })
  // Send all follows the displayed queue order. The item ID breaks ties for drafts with the same timestamp.
  const { items } = OutboxItemListSchema.parse((await w.get(`${ROOT}/items?view=to_review`)).json().data)
  const [first, second] = items
  assert.ok(first && second)
  const confirmed = items.map(({ id, revision }) => ({ id, expectedRevision: revision }))
  const res = await w.send('POST', `${ROOT}/send-all`, { view: 'to_review', confirmed })
  assert.equal(res.statusCode, 200)
  const body = res.json().data
  assert.equal(body.queued, 2)
  assert.equal(body.skipped, 0)
  assert.equal(body.pacing, 'mailbox')
  assert.ok(body.estimatedSeconds > 0)
  const [one, two, rewriting] = await Promise.all([w.item(first.id), w.item(second.id), w.item(third.id)])
  assert.equal(one.status, 'scheduled')
  assert.equal(two.status, 'scheduled')
  assert.equal(rewriting.status, 'with_agent')
  assert.ok(one.scheduled?.at && two.scheduled?.at)
  assert.ok(Date.parse(two.scheduled.at) > Date.parse(one.scheduled.at), 'second item should be paced after first')
  assert.ok(
    w.published.some((event) => (event as { event?: string })?.event === 'comms.outbox.updated'),
    'send-all should publish comms.outbox.updated realtime event',
  )
})

databaseTest('Send all skips changed drafts and never substitutes an unconfirmed row', async (t) => {
  const w = await world(t)
  const { created } = await w.prepare(['approved@example.test', 'changed@example.test', 'unloaded@example.test'])
  const [approved, changed, unloaded] = created
  assert.ok(approved && changed && unloaded)
  const confirmed = [approved, changed].map(({ id }) => ({ id, expectedRevision: 0 }))
  const edited = await w.send('PATCH', `${ROOT}/items/${changed.id}`, { expectedRevision: 0,
    message: { subject: 'Revised after opening', body: 'A different offer' } })
  assert.equal(edited.statusCode, 200)
  const sendAll = (payload: object) => w.send('POST', `${ROOT}/send-all`, payload)
  assert.equal((await sendAll({ view: 'to_review' })).statusCode, 400)
  const result = await sendAll({ view: 'to_review', confirmed })
  assert.equal(result.statusCode, 200)
  assert.equal(result.json().data.queued, 1)
  assert.equal(result.json().data.skipped, 1)
  assert.equal((await w.item(approved.id)).status, 'scheduled')
  assert.equal((await w.item(changed.id)).status, 'to_review')
  assert.equal((await w.item(unloaded.id)).status, 'to_review')
  const repeated = await sendAll({ view: 'to_review', confirmed })
  assert.equal(repeated.json().data.queued, 0)
  assert.equal(repeated.json().data.skipped, 2)
})
