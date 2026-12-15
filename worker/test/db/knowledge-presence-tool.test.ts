import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createPgListener, createPgPool, PgRealtimeTransport, type PgListener } from '@nessie/runtime'
import type { CollabPresenceEvent } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { agentPresenceClientId } from '../../src/run/pa-tools/collaboration-presence.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { runDatabaseTest } from './support.js'
import { seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// `kb_page_presence` against Postgres and a real LISTEN/NOTIFY lane
// (docs/standards/collaboration-presence.md): `kb_page_read`'s admission, the
// same disclosure record, and an answer collected from whoever re-announces
// on the lane — rendered one line per participant, without the run itself.

type Lane = { listener: PgListener; transport: PgRealtimeTransport; close: () => Promise<void> }

const openLane = (): Lane => {
  const url = process.env.DATABASE_URL!
  const pool = createPgPool(url, { max: 2, min: 0 })
  const transport = new PgRealtimeTransport(pool, url)
  const listener = createPgListener(url)
  return { listener, transport, close: async () => { await listener.close(); await pool.end() } }
}

const agentContext = (prisma: PrismaClient, s: TicketWorkSeed, lane: Lane, runId = randomUUID()): BuiltinToolRuntimeContext => ({
  actorContext: {
    actor: { actorId: s.agentId, actorType: 'agent', roles: ['system'] },
    actionContext: { purpose: 'presence', requestId: randomUUID() },
    tenant: { organizationId: s.organizationId },
  },
  agentId: s.agentId,
  agentKind: 'shared',
  channel: { id: s.channelId, organizationId: s.organizationId, owningTeamId: s.teamId, projectId: s.projectId },
  consumedSources: createConsumedSourceSink(),
  ledgerIdentity: null,
  pgListener: lane.listener,
  prisma,
  realtimeTransport: lane.transport,
  run: { id: runId, interactive: false, messageId: randomUUID(), threadId: randomUUID() },
  toolCallId: randomUUID(),
} as unknown as BuiltinToolRuntimeContext)

/** A pane on the page, on any replica: answers every request it did not send with its own frame. */
const pane = (lane: Lane, organizationId: string, event: CollabPresenceEvent): (() => void) =>
  lane.listener.subscribe(lane.transport.notificationChannel, (payload) => {
    const envelope = JSON.parse(payload) as { kind?: string; document?: { pageId: string; event: string; data: { fromClientId?: string } } }
    const document = envelope.document
    if (envelope.kind !== 'document' || document?.event !== 'collab.presence.request') return
    if (document.pageId !== event.location.resourceId || document.data.fromClientId === event.clientId) return
    void lane.transport.publishDocumentEphemeral(document.pageId, organizationId, 'collab.presence', {
      ...event, reason: 'reannounce', ts: new Date().toISOString(),
    })
  })

const personFrame = (pageId: string, userId: string, clientId: string, headingText: string, mode: 'viewing' | 'editing'): CollabPresenceEvent => ({
  clientId,
  reason: 'reannounce',
  location: { surface: 'document', resourceId: pageId, mode, anchor: { kind: 'section', headingText, ordinal: 0 } },
  ts: new Date().toISOString(),
  participant: { type: 'user', id: userId, displayName: 'Dana Rivera', color: '#2563eb' },
})

const seedPage = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const space = await prisma.knowledgeSpace.create({
    data: { createdBy: s.editorId, name: 'Budgets', organizationId: s.organizationId, projectId: s.projectId, visibility: 'project' },
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const page = await provider.createPage({
    authorId: s.editorId, authorType: 'user', createdBy: s.editorId,
    organizationId: s.organizationId, projectId: s.projectId, spaceId: space.id,
    title: 'Q3 budget', body: '<h1>Pricing</h1><p>Four.</p><h1>Forecast</h1><p>Grows.</p>',
    basisScopes: [{ scopeType: 'channel', scopeId: s.channelId }],
  })
  return { page }
}

runDatabaseTest('kb_page_presence lists who re-announced, one line each, never the run itself', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const lane = openLane()
  const subscriptions: (() => void)[] = []
  t.after(async () => {
    for (const unsubscribe of subscriptions) unsubscribe()
    await lane.close(); await s.cleanup(); await prisma.$disconnect()
  })
  const { page } = await seedPage(prisma, s)
  const runId = randomUUID()
  // Dana in two tabs (one participant), and this very run's own client.
  subscriptions.push(pane(lane, s.organizationId, personFrame(page.id, s.editorId, 'tab-a', 'Forecast', 'viewing')))
  subscriptions.push(pane(lane, s.organizationId, personFrame(page.id, s.editorId, 'tab-b', 'Forecast', 'viewing')))
  subscriptions.push(pane(lane, s.organizationId, {
    ...personFrame(page.id, s.agentId, agentPresenceClientId(runId), 'Pricing', 'editing'),
    participant: { type: 'agent', id: s.agentId, runId, displayName: 'Self', color: '#16a34a' },
  }))
  // Give the LISTEN a moment to be in effect before the tool asks.
  await new Promise((resolve) => setTimeout(resolve, 300))

  const context = agentContext(prisma, s, lane, runId)
  const result = await executeBuiltinTool('kb_page_presence', { pageId: page.id }, context)
  assert.equal(result.success, true, result.output)
  assert.equal(result.output, 'Dana Rivera (person) — viewing “Forecast”')

  const recorded = context.consumedSources!.list().map((scope) => `${scope.scopeType}:${scope.scopeId}`)
  assert.ok(recorded.includes(`channel:${s.channelId}`), 'the page version basis is recorded, as kb_page_read records it')
})

runDatabaseTest('kb_page_presence says nobody else is there when nobody answers', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const lane = openLane()
  t.after(async () => { await lane.close(); await s.cleanup(); await prisma.$disconnect() })
  const { page } = await seedPage(prisma, s)
  const result = await executeBuiltinTool('kb_page_presence', { pageId: page.id }, agentContext(prisma, s, lane))
  assert.equal(result.output, 'Nobody else is in this document.')
})

runDatabaseTest('kb_page_presence refuses what kb_page_read refuses and records nothing', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const lane = openLane()
  t.after(async () => { await lane.close(); await s.cleanup(); await prisma.$disconnect() })
  const { page } = await seedPage(prisma, s)

  assert.match((await executeBuiltinTool('kb_page_presence', { pageId: randomUUID() }, agentContext(prisma, s, lane))).output,
    /Knowledge page not found/)

  // A restricted page is people-only, even in a space the agent reads.
  await prisma.knowledgePage.update({ where: { id: page.id }, data: { sensitivityTier: 'restricted' } })
  const context = agentContext(prisma, s, lane)
  const refused = await executeBuiltinTool('kb_page_presence', { pageId: page.id }, context)
  assert.match(refused.output, /You do not have access to this knowledge page\./)
  assert.equal(context.consumedSources!.size(), 0, 'nothing is recorded for a refused read')
})
