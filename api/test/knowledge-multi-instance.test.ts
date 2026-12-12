import { once } from 'node:events'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Pool } from 'pg'
import { PrismaClient } from '@prisma/client'
import { PgRealtimeTransport, type RealtimeNotificationPayload } from '@nessie/runtime'
import {
  applySpreadsheetBatch,
  bootstrapSpreadsheet,
  createSpreadsheetModelCache,
  createSpreadsheetPage,
  createSpreadsheetService,
  collectCollabPresence,
  createKnowledgePresenceService,
  loadWorkbook,
  publishCollabPresence,
  publishCollabPresenceLeave,
  readSpreadsheetRange,
  requestCollabPresence,
  type SpreadsheetModelCache,
  type SpreadsheetWorkbook,
} from '@nessie/knowledge'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { CollabParticipant, SpreadsheetBatchSummary } from '@nessie/schemas'

import { createDocumentLane, type DocumentSseConnection } from '../src/realtime/document-lane.js'

/**
 * The multi-instance smoke case: two API replicas, one database, one page.
 *
 * Everything the live lane promises is a *cross-process* promise, and nothing
 * in-process can check it. Both halves of this file are therefore real: a real
 * `PgRealtimeTransport` per instance with its own pool and its own LISTEN
 * session, a real document lane per instance, and a real spreadsheet service
 * per instance with **its own model cache**. A shared fake would pass while
 * production dropped every event.
 *
 * Three things are proved, and each is a separate way the design can be wrong:
 *
 * 1. **Ops cross.** A batch applied on instance A arrives on a document stream
 *    held by instance B. If the write door published in-process only, a person
 *    whose SSE landed on another replica would watch a frozen grid.
 * 2. **Collaboration presence crosses instances** (contract §9): a frame
 *    published on A reaches B's pane; a snapshot collector on B asks, A's pane
 *    answers, and the answer is in B's snapshot; a leave on A removes the
 *    client from B's collector; and a document page crosses as a spreadsheet
 *    does. Presence is stateless by design (`collaboration-presence.md`), so
 *    this round trip is the *only* thing that puts a peer on another replica
 *    into the strip.
 * 3. **The cache is not an authority.** B's model cache holds the page at the
 *    seq it last saw. A writes. B's next read still answers with A's value,
 *    because every read fast-forwards from the journal under the page lock.
 *
 * The two transports share one NOTIFY channel, unique per run, so the case is
 * honest on a database other suites are using at the same time.
 */

const databaseUrl = process.env['DATABASE_URL']
const dbTest = databaseUrl ? test : test.skip

type Instance = {
  label: string
  transport: PgRealtimeTransport
  cache: SpreadsheetModelCache
  service: ReturnType<typeof createSpreadsheetService>
  presence: ReturnType<typeof createKnowledgePresenceService>
  lane: ReturnType<typeof createDocumentLane>
  /** Raw SSE frames written to this instance's one open pane. */
  written: string[]
  connection: DocumentSseConnection
  close: () => Promise<void>
}

/** The multi-instance case never snapshots, so nothing here stores bytes. */
const inertFileService = {
  store: async () => {
    throw new Error('the multi-instance case must not write a file')
  },
  openStream: async () => null,
  openDownload: async () => null,
  delete: async () => true,
  purgeKnowledgePageFiles: async () => undefined,
  purgeEmailMessageFiles: async () => undefined,
  checkQuota: async () => ({ allowed: true }),
  currentUsage: async () => ({ usedBytes: 0n, limitBytes: null }),
  usageForScope: async () => 0n,
  setThumbnail: async () => undefined,
} as unknown as FileService

const startInstance = async (input: {
  label: string
  channel: string
  prisma: PrismaClient
  pageId: string
  organizationId: string
  userId: string
}): Promise<Instance> => {
  const pool = new Pool({ connectionString: databaseUrl as string, max: 2 })
  const transport = new PgRealtimeTransport(pool, databaseUrl as string, input.channel)
  const cache = createSpreadsheetModelCache()
  const provider = createNativeKnowledgeProvider(input.prisma)
  const service = createSpreadsheetService({
    prisma: input.prisma,
    fileService: inertFileService,
    cache,
    createPage: (created) => provider.createPage(created),
    addFileVersion: (version) => provider.addFileVersion(version),
    publish: async (event, published) => {
      await transport.publishDocumentEphemeral(
        published.pageId,
        published.organizationId,
        event,
        published.data,
      )
    },
  })
  const presence = createKnowledgePresenceService({
    prisma: input.prisma,
    publish: async (event, published) => {
      await transport.publishDocumentEphemeral(published.pageId, published.organizationId, event, published.data)
    },
  })
  const lane = createDocumentLane({
    canAccessOrganizationEvent: async () => true, canAccessKnowledgePage: async () => true,
  })

  const written: string[] = []
  const connection = {
    kind: 'document',
    pageId: input.pageId,
    spaceId: 'space',
    organizationId: input.organizationId,
    userId: input.userId,
    teamId: input.organizationId,
    clientId: `${input.label}-pane`,
    saturated: false,
    response: {
      once: () => undefined,
      write: (chunk: string) => {
        written.push(chunk)
        return true
      },
    },
  } as unknown as DocumentSseConnection
  lane.documentConnections.add(connection)

  await transport.listen(async (payload: RealtimeNotificationPayload) => {
    if (payload.kind !== 'document') return
    await lane.deliverDocumentNotification(payload)
  })

  return {
    label: input.label,
    transport,
    cache,
    service,
    presence,
    lane,
    written,
    connection,
    close: async () => {
      await transport.close()
      await pool.end()
    },
  }
}

/** SSE frames are `event: <name>\ndata: <json>\n\n`. */
const framesOf = (written: string[]): { event: string; data: Record<string, unknown> }[] =>
  written.map((chunk) => {
    const [head, body] = chunk.split('\ndata: ')
    return {
      event: (head ?? '').replace('event: ', ''),
      data: JSON.parse((body ?? '{}').trim()) as Record<string, unknown>,
    }
  })

/**
 * NOTIFY is delivered on another connection's own schedule, so the case waits
 * for the frame rather than for a fixed sleep — a sleep would be either flaky
 * or slow, and this fails with the frames it did see.
 */
const waitForFrame = async (
  written: string[],
  event: string,
  timeoutMs = 5_000,
): Promise<{ event: string; data: Record<string, unknown> }> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const frame = framesOf(written).find((candidate) => candidate.event === event)
    if (frame) return frame
    if (Date.now() > deadline) {
      throw new Error(
        `no '${event}' frame within ${timeoutMs}ms; saw ${JSON.stringify(framesOf(written).map((f) => f.event))}`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const cellSummary = (): SpreadsheetBatchSummary => ({
  structuralKind: null,
  sheetIndexes: [0],
  cellCount: 1,
  touched: [],
})

/** The browser's flush, exactly: pause, edit, resume, evaluate, flush. */
const diffsFor = (client: SpreadsheetWorkbook, edit: () => void): Buffer => {
  client.native.flushSendQueue()
  client.model.pauseEvaluation()
  edit()
  client.model.resumeEvaluation()
  client.model.evaluate()
  return Buffer.from(client.native.flushSendQueue())
}

dbTest('two replicas share one page: ops cross, presence re-announces, the cache is not an authority', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const channel = `nessie_realtime_mi_${randomUUID().replace(/-/g, '')}`.slice(0, 60)
  let instanceA: Instance | null = null
  let instanceB: Instance | null = null

  try {
    await prisma.organization.create({ data: { id: organizationId, name: `multi-${organizationId}` } })
    await prisma.user.create({
      data: { id: userId, email: `${userId}@multi.test`, displayName: 'Multi tester' },
    })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'multi project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'multi team' } })
    const space = await prisma.knowledgeSpace.create({
      data: {
        organizationId,
        projectId: project.id,
        teamId: team.id,
        name: 'multi space',
        visibility: 'project',
        createdBy: userId,
      },
    })

    // The page is created through one instance's service; the other has never
    // heard of it, which is the state a second replica is actually in.
    const bootstrapper = createSpreadsheetService({
      prisma,
      fileService: inertFileService,
      cache: createSpreadsheetModelCache(),
      createPage: (created) => createNativeKnowledgeProvider(prisma).createPage(created),
      addFileVersion: (version) => createNativeKnowledgeProvider(prisma).addFileVersion(version),
    })
    const page = await createSpreadsheetPage(bootstrapper, {
      organizationId,
      spaceId: space.id,
      projectId: project.id,
      title: 'Shared across replicas',
      authorId: userId,
      authorType: 'user',
      createdBy: userId,
    })

    instanceA = await startInstance({ label: 'a', channel, prisma, pageId: page.id, organizationId, userId })
    instanceB = await startInstance({ label: 'b', channel, prisma, pageId: page.id, organizationId, userId })

    const actor = { type: 'user' as const, id: userId, displayName: 'Multi tester' }
    const attribution = {
      organizationId,
      actorType: 'user',
      actorId: userId,
    } as unknown as Parameters<typeof applySpreadsheetBatch>[1]['attribution']

    // ── 3, first half: warm B's cache *before* A writes ──────────────────
    // A cache that was populated after the write would prove nothing; this is
    // the stale entry the fast-forward has to get past. A bootstrap on its own
    // would not do it — it hands the client the hot snapshot and the journal
    // tail without ever building a server model — so B's pane is simulated
    // properly: bootstrap for the bytes, then a read, which is what puts a
    // model in the cache.
    const bootstrapped = await bootstrapSpreadsheet(instanceB.service, {
      organizationId,
      pageId: page.id,
      viewer: { canWrite: true, actor },
    })
    await readSpreadsheetRange(instanceB.service, {
      organizationId,
      pageId: page.id,
      sheet: 0,
      range: { r0: 1, c0: 1, r1: 1, c1: 1 },
    })
    assert.equal(instanceB.cache.get(page.id)?.seq, 0, "B's cache must hold the page at seq 0")

    // ── 1: a batch applied on A is delivered on B's stream ───────────────
    const client = loadWorkbook(Buffer.from(bootstrapped.snapshot.bytes, 'base64'))
    const applied = await applySpreadsheetBatch(
      instanceA.service,
      {
        organizationId,
        pageId: page.id,
        clientOpId: randomUUID(),
        actor,
        attribution,
        source: {
          kind: 'client',
          diffs: diffsFor(client, () => client.model.setUserInput(0, 1, 1, 'from instance A')),
          baseSeq: 0,
        },
      },
      cellSummary(),
    )
    assert.equal(applied.batch?.seq, 1)

    const ops = await waitForFrame(instanceB.written, 'sheet.ops')
    assert.equal(ops.data['seq'], 1)
    assert.equal(ops.data['pageId'], page.id)
    // A's own pane sees it too — the publisher does not special-case itself,
    // and the client drops its own `clientOpId`.
    assert.equal((await waitForFrame(instanceA.written, 'sheet.ops')).data['seq'], 1)

    // ── 2a: a collab.presence published on A reaches B's connection ──────
    const participant: CollabParticipant = { type: 'user', id: userId, displayName: 'Multi tester', color: '#2563eb' }
    const cellsFrame = (clientId: string) => ({
      clientId,
      reason: 'reannounce' as const,
      location: {
        surface: 'spreadsheet' as const, resourceId: page.id, mode: 'viewing' as const,
        anchor: { kind: 'cells' as const, sheet: 0, selection: { r0: 1, c0: 1, r1: 1, c1: 1 }, cursor: { r: 1, c: 1 } },
      },
      ts: new Date().toISOString(),
    })
    const publishOnA = (clientId: string) => publishCollabPresence(instanceA!.presence, {
      organizationId, resourceId: page.id, surface: 'spreadsheet', frame: cellsFrame(clientId), participant, canWrite: true,
    })
    await publishOnA('a-pane')
    const announced = await waitForFrame(instanceB.written, 'collab.presence')
    assert.equal(announced.data['clientId'], 'a-pane')
    assert.equal((announced.data['participant'] as { id?: string }).id, userId)
    // Stamped by the server from the head, so B can label the peer's sheet
    // without a lookup of its own.
    assert.equal((announced.data['location'] as { anchor: { sheetName?: string } }).anchor.sheetName, 'Sheet1')

    // ── 2b: B's collector asks, A's pane answers, B's snapshot holds it ──
    // A's pane answers every request it hears, as a browser does.
    const collectOnB = async (pageId: string, lastEvent: string, then: () => Promise<void>) => {
      let received!: () => void
      const delivery = new Promise<void>(resolve => { received = resolve })
      return collectCollabPresence({
        resourceId: pageId,
        requestFrom: `snapshot:${randomUUID()}`,
        sleep: async () => {
          const timeout = AbortSignal.timeout(5_000)
          await Promise.race([delivery, once(timeout, 'abort').then(() => {
            throw new Error(`No ${lastEvent} delivered to replica B`)
          })])
        },
        publishRequest: async () => {
          await requestCollabPresence(instanceB!.presence, { organizationId, resourceId: pageId, fromClientId: 'b-collector' })
          await then()
        },
        subscribe: onEvent => instanceB!.lane.subscribeDocumentEvents(pageId, document => {
          onEvent({ event: document.event, data: document.data })
          if (document.event === lastEvent) received()
        }),
      })
    }
    instanceA.written.length = 0
    const answered = await collectOnB(page.id, 'collab.presence', async () => {
      await waitForFrame(instanceA!.written, 'collab.presence.request')
      await publishOnA('a-pane')
    })
    assert.deepEqual(answered.participants.map((event) => event.clientId), ['a-pane'])
    assert.equal(answered.participants[0]?.participant.id, userId)

    // ── 2c: a leave published on A removes the client from B's collector ─
    instanceA.written.length = 0
    const left = await collectOnB(page.id, 'collab.presence.leave', async () => {
      await waitForFrame(instanceA!.written, 'collab.presence.request')
      await publishOnA('a-pane')
      await publishCollabPresenceLeave(instanceA!.presence, {
        organizationId, resourceId: page.id, clientId: 'a-pane', participantKey: `user:${userId}`,
      })
    })
    assert.deepEqual(left.participants, [], 'a leave on another replica empties the snapshot at once')

    // ── 2d: a document page — not only a spreadsheet — crosses too ────────
    const documentPage = await createNativeKnowledgeProvider(prisma).createPage({
      organizationId, spaceId: space.id, projectId: project.id, title: 'Shared prose',
      body: '<h1>Pricing</h1><p>Four.</p>', authorId: userId, authorType: 'user', createdBy: userId,
    })
    const prose = await collectOnB(documentPage.id, 'collab.presence', async () => {
      await publishCollabPresence(instanceA!.presence, {
        organizationId, resourceId: documentPage.id, surface: 'document', participant, canWrite: true,
        frame: {
          clientId: 'a-doc-pane', reason: 'move', ts: new Date().toISOString(),
          location: {
            surface: 'document', resourceId: documentPage.id, mode: 'editing',
            anchor: { kind: 'section', headingText: 'Pricing', ordinal: 0 },
          },
        },
      })
    })
    assert.deepEqual(prose.participants.map((event) => [event.clientId, event.location.mode]), [['a-doc-pane', 'editing']])

    // ── 3, second half: B reads A's value through its stale cache ────────
    const read = await readSpreadsheetRange(instanceB.service, {
      organizationId,
      pageId: page.id,
      sheet: 0,
      range: { r0: 1, c0: 1, r1: 1, c1: 1 },
    })
    assert.equal(read.rows[0]?.[0]?.value, 'from instance A')
    assert.equal(
      instanceB.cache.get(page.id)?.seq,
      1,
      "B's cache must have been fast-forwarded to A's seq, not replaced wholesale",
    )
  } finally {
    await instanceA?.close()
    await instanceB?.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
