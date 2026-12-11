import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'

import { listLocalMemories } from '../../../api/src/services/agent-local-memories.js'
import { cleanLocalMemory, seedLocalMemory } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { estimateTokens } from '../../src/run/context-management.js'
import { MEMORY_ENTRY_CHARS, memorySectionBudgetTokens, packMemorySection, renderMemoryBlocks,
  renderMemorySection } from '../../src/run/execute/memory-budget.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

const qualifier = 'Výjimka: only with signed consent, −125,50 Kč on 2026-12-01T09:30:00+05:45.'
type Page = { id: string; content: string; nextOffset: number | null }
const cases = ['K02', 'K04'] as const

const validScalars = (text: string) => {
  assert.equal(Buffer.from(text).toString('utf8'), text, 'page or preview must contain complete Unicode scalars')
}

for (const kind of cases) {
  runDatabaseTest(kind + ' preserves exact body and stable reference at compact and body boundaries', async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const id = s.thoughts.devRoom
      const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      const read = async (offset?: number) => JSON.parse(await runMemoryReadTool(context, { id, offset })) as Page
      const sizes = [3999, 4000, 4001]
      for (const size of sizes) {
        const content = 'á'.repeat(size - qualifier.length) + qualifier
        await prisma.thought.update({ where: { id }, data: { content,
          memoryType: kind === 'K04' ? 'procedural' : 'semantic' } })
        const first = await read()
        assert.equal(first.id, id)
        assert.equal(first.nextOffset, size > 4000 ? 4000 : null)
        const rest = first.nextOffset === null ? '' : (await read(first.nextOffset)).content
        assert.deepEqual(Buffer.from(first.content + rest), Buffer.from(content))
        assert.equal((await read(size - 1)).content, '.')
        for (const invalid of [-1, size, size + 1]) await assert.rejects(read(invalid), /nonnegative|beyond/)
      }

      const content = 'á'.repeat(3999) + '🧭' + qualifier
      await prisma.thought.update({ where: { id }, data: { content } })
      const first = await read(0)
      assert.equal(first.nextOffset, 3999)
      assert.equal(first.content.length, 3999)
      const second = await read(first.nextOffset!)
      assert.equal(second.nextOffset, null)
      assert.ok(second.content.startsWith('🧭'))
      validScalars(first.content)
      validScalars(second.content)
      assert.deepEqual(Buffer.from(first.content + second.content), Buffer.from(content))
      await assert.rejects(read(4000), /Unicode character boundary/)
      assert.equal((await read(4001)).content, qualifier)

      const searchBody = 'é'.repeat(1996) + '🧭' + qualifier
      await prisma.thought.update({ where: { id }, data: { content: searchBody } })
      const preview = await runMemorySearchTool(context, { query: id })
      validScalars(preview)
      assert.match(preview, /\.\.\.$/)
      assert.match(preview, /view=preview/)

      const reference = '[memory ' + id + ']'
      const entries = (text: string) => {
        const entry = { id, reference, text }
        return { cards: [], learned: [],
          procedures: kind === 'K04' ? [entry] : [], thoughts: kind === 'K02' ? [entry] : [] }
      }
      const render = (text: string) => {
        const section = renderMemorySection(entries(text))
        const line = section.text!.split('\n').at(-1)!.replace(/^(?:1\.|-) /, '')
        validScalars(line)
        assert.ok(line.endsWith(reference))
        return line
      }
      if (kind === 'K02') {
        const available = MEMORY_ENTRY_CHARS - reference.length - 1
        assert.equal(render('é'.repeat(available - 1)).length, MEMORY_ENTRY_CHARS - 1)
        assert.equal(render('é'.repeat(available)).length, MEMORY_ENTRY_CHARS)
        assert.equal(render('é'.repeat(available + 1)).length, MEMORY_ENTRY_CHARS)
        const split = render('é'.repeat(available - 4) + '🧭' + 'é'.repeat(4))
        assert.equal(split.length, MEMORY_ENTRY_CHARS - 1)
        assert.ok(split.endsWith('... ' + reference))
      } else {
        const windows = [32767, 32768, 32769, 98303, 98304, 98305]
        const limits = windows.map(memorySectionBudgetTokens)
        assert.deepEqual(limits, [240, 240, 480, 480, 480, 900])
        for (const budgetTokens of new Set(limits)) {
          const suffix = ' 🧭 ' + qualifier
          const overhead = renderMemorySection(entries(suffix.trimStart())).text!.length
          for (const delta of [-1, 0, 1]) {
            const text = 'é'.repeat(4 * budgetTokens - overhead - 1 + delta) + suffix
            const input = entries(text)
            const full = renderMemorySection(input).text!
            assert.equal(full.length, 4 * budgetTokens + delta)
            const packed = packMemorySection({ ...input, budgetTokens })
            const blocks = renderMemoryBlocks(packed.selected)
            if (delta > 0) {
              assert.equal(packed.text, null)
              assert.deepEqual(blocks, [])
              assert.deepEqual(packed.omitted, [{ id, section: 'memory_procedures', reason: 'budget' }])
            } else {
              assert.equal(packed.text, full)
              assert.equal(blocks.length, 1)
              assert.ok(blocks[0]!.text.endsWith(suffix + ' ' + reference))
              assert.ok(estimateTokens(blocks[0]!.text) <= budgetTokens)
            }
          }
        }
        t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K04/R08', observations: {
          windows, limits, entryOffsetsInCodeUnits: [-1, 0, 1], id, qualifier,
          completeOrOmittedInBothFormats: true,
        } }))
      }
      const empty = packMemorySection({ ...entries(qualifier), budgetTokens: 1 })
      assert.equal(empty.text, null)
      assert.deepEqual(empty.omitted.map(item => item.reason), ['budget'])
      t.diagnostic('catalogue ' + JSON.stringify({ pair: kind + '/R18', observations: {
        id, bodySizes: sizes, compactCap: kind === 'K02' ? MEMORY_ENTRY_CHARS : null,
        splitOffsetDenied: 4000, continuationOffset: first.nextOffset,
        qualifier, exactUtf8: true, previewScalarIntegrity: true, completeEntryOmissionReason: 'budget', bytesPreservedWithoutHardWrapping: true,
      } }))
    })
  })
}

runDatabaseTest('local memory list observes 99, 100 and 101 actual candidates at the public page cap', async t => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  t.after(async () => { await pool.end(); await prisma.$disconnect() })
  const f = await seedLocalMemory(prisma)
  try {
    const deps = { prisma, pool, client: null, connection: null }
    const actor = await prepareLocalFixtureActor(prisma, f.actor())
    for (const family of ['knowledge', 'procedure'] as const) {
      const ids: string[] = []
      const listFamily = (limit: number, offset = 0) =>
        listLocalMemories(deps, actor, f.agent.id, { scope: 'personal', query: family, limit, offset })
      for (let count = 1; count <= 101; count++) {
        const thought = await f.save('Renewal ' + family + ' précis ' + count + ' ' + qualifier)
        const roomFact = { memoryCategory: 'fact', audienceType: 'channel', audienceId: f.channel.id,
          ownerType: 'agent', ownerId: f.agent.id, userId: null } as const
        await prisma.thought.update({ where: { id: thought.id }, data: { ...roomFact,
          memoryType: family === 'knowledge' ? 'semantic' : 'procedural', createdAt: new Date(2025, 0, 1, 0, 0, count) } })
        ids.unshift('local.' + thought.id)
        if (count < 99) continue
        const page = await listFamily(100)
        assert.deepEqual(page.records.map(row => row.revisionId), ids.slice(0, 100))
        assert.equal(page.nextOffset, count === 101 ? 100 : null)
        assert.ok(page.records.every(record => record.text.endsWith(qualifier)))
      }
      for (const limit of [99, 100, 101]) {
        const page = await listFamily(limit)
        const expected = Math.min(limit, 100)
        assert.equal(page.records.length, expected)
        assert.equal(page.nextOffset, expected)
        const rest = await listFamily(limit, page.nextOffset!)
        assert.deepEqual([...page.records, ...rest.records].map(row => row.revisionId), ids)
        assert.equal(rest.nextOffset, null)
      }
      t.diagnostic('catalogue-list ' + JSON.stringify({ pair: family === 'knowledge' ? 'K02/R18' : 'K04/R18',
        family, rowCounts: [99, 100, 101], requestedLimits: [99, 100, 101], cap: 100,
        permittedIdsInOrder: ids.length }))
    }
  } finally {
    await cleanLocalMemory(prisma, f)
  }
})

runDatabaseTest('K25 held page rejects a revoked grant while the same exact revision stays readable to an authorized control', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const id = s.thoughts.financeRoom
    const content = 'é'.repeat(3999) + '🧭' + qualifier
    const roomScope = await prisma.thought.findUniqueOrThrow({ where: { id }, select: {
      organizationId: true, teamId: true, projectId: true, channelId: true,
      ownerId: true, ownerType: true, audienceId: true, audienceType: true, visibility: true,
    } })
    await prisma.thought.update({ where: { id }, data: { content } })
    const { id: procedureId } = await prisma.thought.create({ data: {
      ...roomScope, content, contentHash: randomUUID(), memoryType: 'procedural',
    } })
    const ceo = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    const first = JSON.parse(await runMemoryReadTool(ceo.context, { id })) as Page
    assert.equal(first.nextOffset, 3999)
    const procedureFirst = JSON.parse(await runMemoryReadTool(ceo.context, { id: procedureId })) as Page
    assert.equal(procedureFirst.nextOffset, 3999)
    const proof = ceo.sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === id)
    assert.ok(proof)
    const withProof = () => authorizeMemorySource({ prisma, searchConfig: {
      pool, modelClient: ceo.context.memoryCaptureConfig!.modelClient,
    } } as never, { actorContext: ceo.context.actorContext } as never, ceo.run, proof)
    await withProof()

    await prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.ceoId } })
    await prisma.projectMember.deleteMany({ where: { projectId: s.financeProjectId, userId: s.ceoId } })
    await assert.rejects(runMemoryReadTool(ceo.context, { id, offset: first.nextOffset }), /unavailable|not readable/)
    await assert.rejects(withProof(), /withdrawn|no longer readable/)
    await assert.rejects(runMemoryReadTool(ceo.context, { id: procedureId, offset: procedureFirst.nextOffset }),
      /unavailable|not readable/)
    assert.equal(JSON.parse(await runMemoryReadTool(ceo.context, { id: s.thoughts.devRoom })).id, s.thoughts.devRoom)

    const cfo = await toolRun(prisma, pool, s, {
      agentKind: 'shared', channelId: s.financeRoomId, systemChannelType: null,
    }, { live: true, userId: s.cfoId })
    const controlFirst = JSON.parse(await runMemoryReadTool(cfo.context, { id })) as Page
    const controlNext = JSON.parse(await runMemoryReadTool(cfo.context, { id, offset: controlFirst.nextOffset })) as Page
    assert.equal(controlFirst.content, first.content)
    assert.equal(controlNext.id, id)
    assert.equal(controlNext.nextOffset, null)
    validScalars(controlNext.content)
    assert.deepEqual(Buffer.from(controlFirst.content + controlNext.content), Buffer.from(content))
    const procedureControl = JSON.parse(await runMemoryReadTool(cfo.context, { id: procedureId, offset: 3999 })) as Page
    assert.equal(procedureControl.content, controlNext.content)
    for (const [pair, thoughtId] of [['K02/R18', id], ['K04/R18', procedureId]]) {
      t.diagnostic('catalogue-grant ' + JSON.stringify({ pair, thoughtId, revokedOffset: 3999,
        sameRevisionAllowedToAuthorizedControl: true }))
    }

    await prisma.thought.update({ where: { id }, data: { content: content.replace('−125,50', '−126,50') } })
    await assert.rejects(authorizeMemorySource({ prisma, searchConfig: {
      pool, modelClient: cfo.context.memoryCaptureConfig!.modelClient,
    } } as never, { actorContext: cfo.context.actorContext } as never, cfo.run, proof), /changed/)
    const revisedStart = JSON.parse(await runMemoryReadTool(cfo.context, { id })) as Page
    const revised = JSON.parse(await runMemoryReadTool(cfo.context, { id, offset: revisedStart.nextOffset })) as Page
    assert.match(revised.content, /−126,50 Kč/)
    const current = cfo.sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === id
      && source.hash !== proof.hash)
    assert.ok(current?.hash)
    t.diagnostic('catalogue-source ' + JSON.stringify({ pair: 'K25/R03', id, oldHash: proof.hash,
      currentHash: current.hash, revisedAmount: '−126,50 Kč', heldOldProofDenied: true }))
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K25/R18', observations: {
      id, versionHash: proof.hash, deniedHeldOffset: first.nextOffset, deniedHeldVersion: true,
      sameRevisionAllowedToMatchedReader: true, exactUtf8: true, qualifier,
    } }))
  })
})

runDatabaseTest('local memory continuation skips denied source rows without changing candidate offsets', async t => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let queryCount = 0
  prisma.$on('query', () => { queryCount++ })
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  t.after(async () => { await pool.end(); await prisma.$disconnect() })
  const f = await seedLocalMemory(prisma)
  try {
    const deps = { prisma, pool, client: null, connection: null }
    const actor = await prepareLocalFixtureActor(prisma, f.actor())
    const revoked = await prisma.message.create({ data: {
      threadId: f.thread.id, role: 'user', userId: f.user.id, content: 'Authorize these saved memories.',
    } })
    const roomFact = { memoryCategory: 'fact', audienceType: 'channel', audienceId: f.channel.id,
      ownerType: 'agent', ownerId: f.agent.id, userId: null } as const
    const seed = async (name: string, order: number, sourceId?: string, procedure = false) => {
      const thought = await f.save(name, sourceId ? { source_message_id: sourceId } : {})
      await prisma.thought.update({ where: { id: thought.id }, data: { ...roomFact,
        memoryType: procedure ? 'procedural' : 'semantic', createdAt: new Date(Date.UTC(2025, 0, 1, 0, 0, order)) } })
      return 'local.' + thought.id
    }
    const second = await seed('Échéance procedure B', 200, undefined, true)
    const first = await seed('Échéance knowledge A', 220)
    const hiddenFirst = await seed('Échéance denied ahead', 210, revoked.id)
    for (let i = 0; i < 100; i++) await seed('Échéance denied tail ' + i, i + 20, revoked.id)
    await seed('Outside the query', 215)
    const list = (offset = 0) => listLocalMemories(deps, actor, f.agent.id,
      { scope: 'personal', query: 'éCHÉANCE', limit: 2, offset })
    const ids = (page: Awaited<ReturnType<typeof list>>) => page.records.map(row => row.revisionId)
    const permitted = await list()
    assert.deepEqual(ids(permitted), [first, hiddenFirst], 'matched control is readable while its source is live')
    assert.equal(permitted.nextOffset, 2, 'existing numeric continuation points to the third candidate')
    assert.equal(ids(await list(permitted.nextOffset!))[0], second)

    await prisma.message.update({ where: { id: revoked.id }, data: { deletedAt: new Date() } })
    const before = queryCount
    const terminal = await list()
    const terminalQueryCount = queryCount - before
    assert.ok(terminalQueryCount < 50, 'authority checks must batch the 103 candidates')
    assert.deepEqual(ids(terminal), [first, second])
    assert.equal(terminal.nextOffset, null, 'a full page with only unreadable candidates after it must terminate')

    const last = await seed('Échéance procedure C', 19, undefined, true)
    const page = await list()
    assert.deepEqual(ids(page), [first, second], 'early denied candidates do not shorten the readable page')
    assert.ok(page.nextOffset! >= 100, 'the next readable candidate is in a later batch')
    const continuation = await list(page.nextOffset!)
    assert.deepEqual(ids(continuation), [last], 'returned offset keeps the next readable item exactly once')
    assert.equal(continuation.nextOffset, null)
    assert.deepEqual(ids(await list(permitted.nextOffset!)), [second, last], 'older raw offsets retain their meaning')
    for (const pair of ['K02/R18', 'K04/R18']) {
      t.diagnostic('catalogue-readable-list ' + JSON.stringify({ pair, terminalFullPage: true,
        hiddenSourceExcluded: hiddenFirst, earlyHiddenDidNotShortenPage: true, continuationOffset: page.nextOffset,
        legacyRawOffsetPreserved: permitted.nextOffset, terminalQueryCount, visibleControlBeforeRevocation: true, queryRetained: true }))
    }
  } finally {
    await cleanLocalMemory(prisma, f)
  }
})
