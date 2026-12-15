import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { linkThoughts } from '@nessie/memory'

import { estimateTokens } from '../../src/run/context-management.js'
import { memorySectionBudgetTokens, packMemorySection, renderMemoryBlocks,
  renderMemorySection } from '../../src/run/execute/memory-budget.js'
import { memoryIndexParts } from '../../src/run/execute/memory-index.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { isStandingFact } from '../../src/run/execute/standing-facts.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { elsewhereVector, insertMatrixThought, paraphraseVector,
  recallForMatrix } from './memory-catalogue-matrix-helper.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

const observe = (t: TestContext, pair: string, observations: Record<string, unknown>) => {
  t.diagnostic('catalogue ' + JSON.stringify({ pair, observations }))
}

type BodyPage = { id: string; content: string; nextOffset: number | null }

runDatabaseTest('R03 exact paged reads and equivalent denials for K26 reasoning and K27 relations', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const actor = { organizationId: s.organizationId, actorType: 'user', actorId: s.devId }
    const suffix = 'Trailing qualification: verify settlement receipt before closing.'
    const body = 'Reasoning archive record. ' + 'Detailed justification. '.repeat(210) + suffix
    const k26Id = await insertMatrixThought(pool, s, { content: body, metadata: { kind: 'decision' } })
    const k26Hidden = await insertMatrixThought(pool, s, {
      audience: { id: s.financeRoomId, type: 'channel' }, content: body,
      projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
    })
    await prisma.thoughtReasoning.create({
      data: { ...actor, thoughtId: k26Id, reasoningType: 'decision',
        reasoning: 'Keep settlement receipts', alternatives: [{ rejected: 'Trust chat claim' }] },
    })

    const k27Target = await insertMatrixThought(pool, s, { content: 'Corroborating receipt anchor.' })
    const k27Id = await insertMatrixThought(pool, s, {
      content: 'Relation anchor record. ' + 'Supporting trace note. '.repeat(210) + suffix,
      metadata: { kind: 'knowledge' },
    })
    const k27Hidden = await insertMatrixThought(pool, s, {
      audience: { id: s.financeRoomId, type: 'channel' }, content: 'Hidden relation twin.',
      projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
    })
    const linkId = await linkThoughts({ ...actor, sourceId: k27Id, targetId: k27Target, relation: 'supports' }, pool)

    const denial = { message: 'This memory is unavailable or its source is not readable here.' }
    for (const entry of [
      { pair: 'K26/R03', id: k26Id, hiddenId: k26Hidden, extra: { reasoningAttached: true } },
      { pair: 'K27/R03', id: k27Id, hiddenId: k27Hidden, extra: { linkId, targetId: k27Target } },
    ]) {
      const { context, sink, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      const p1 = JSON.parse(await runMemoryReadTool(context, { id: entry.id })) as BodyPage
      assert.equal(p1.nextOffset, 4000)
      assert.ok(!p1.content.includes(suffix))
      const p2 = JSON.parse(await runMemoryReadTool(context, { id: entry.id, offset: p1.nextOffset })) as BodyPage
      assert.equal(p2.nextOffset, null)
      assert.ok(p2.content.endsWith(suffix))
      const proof = sink.admittedVersions!().find(src => src.kind === 'thought' && src.id === entry.id)
      assert.ok(proof?.hash)
      await authorizeMemorySource(
        { prisma, searchConfig: { pool, modelClient: context.memoryCaptureConfig!.modelClient } } as never,
        { actorContext: context.actorContext } as never, context.runContext!, proof,
      )
      const missingId = randomUUID()
      await assert.rejects(runMemoryReadTool(context, { id: entry.hiddenId }), denial)
      await assert.rejects(runMemoryReadTool(context, { id: missingId }), denial)
      const receipts = await prisma.thoughtRecall.findMany({
        where: { runId: run.run.id }, select: { thoughtId: true },
      })
      assert.deepEqual(receipts.map(r => r.thoughtId), [entry.id])
      observe(t, entry.pair, { id: entry.id, hiddenId: entry.hiddenId, missingId,
        versionHash: proof.hash, pageOffsets: [0, p1.nextOffset], receiptCount: receipts.length, ...entry.extra })
    }
  })
})

runDatabaseTest('R04 exact, lexical, synthetic-vector hybrid and absent-query honesty across K02-K08', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const specs = [
      { pair: 'K02/R04', kind: 'knowledge', token: 'CobaltRenewal881', text: 'CobaltRenewal881 renews at 140 credits.' },
      { pair: 'K03/R04', kind: 'experience', token: 'TrialCondA442', text: 'TrialCondA442 failed under cold cache.' },
      { pair: 'K05/R04', kind: 'template', token: 'BriefLayout553', text: 'BriefLayout553 requires Risk and Owner.' },
      { pair: 'K06/R04', kind: 'example', token: 'InvoiceEx664', text: 'InvoiceEx664 shows net-15 settlement steps.' },
      { pair: 'K07/R04', kind: 'decision', token: 'RoutingDec775', text: 'RoutingDec775 keeps night handoff staffed.' },
      { pair: 'K08/R04', kind: 'constraint', token: 'FreezeCap996', text: 'FreezeCap996 caps Q4 spend at 5000 EUR.' },
    ] as const

    for (const spec of specs) {
      const id = await insertMatrixThought(pool, s, {
        content: spec.text, embedding: paraphraseVector(), metadata: { kind: spec.kind },
      })
      const hiddenId = await insertMatrixThought(pool, s, {
        audience: { id: s.financeRoomId, type: 'channel' }, content: spec.text + ' Secret twin.',
        embedding: paraphraseVector(), metadata: { kind: spec.kind },
        projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
      })

      const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      context.memoryCaptureConfig!.modelClient = {
        embed: async () => paraphraseVector(), embeddingModel: 'test-embedding',
      } as never

      const byId = await runMemorySearchTool(context, { query: id })
      assert.deepEqual(memoryIdsIn(byId), [id])

      const hybridHit = await runMemorySearchTool(context, { query: 'synthetic vector probe' })
      assert.ok(memoryIdsIn(hybridHit).includes(id))
      assert.ok(!memoryIdsIn(hybridHit).includes(hiddenId))

      context.memoryCaptureConfig!.lexicalOnly = true
      const byLexical = await runMemorySearchTool(context, { query: spec.token })
      assert.ok(memoryIdsIn(byLexical).includes(id))
      assert.ok(!memoryIdsIn(byLexical).includes(hiddenId))

      const misspelled = await runMemorySearchTool(context, { query: spec.token + 'zzzztypo' })
      assert.equal(memoryIdsIn(misspelled).length, 0)
      assert.match(misspelled, /No matching memories|exact words|lexical/i)

      observe(t, spec.pair, { id, hiddenId, exactIdHit: true, syntheticVectorHybridHit: true,
        lexicalHit: true, hiddenExcluded: true, absentLexicalHonest: true })
    }
  })
})

runDatabaseTest('R05 automatic versus deliberate recall across K01, K04, K10-K14, K18 and K24', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const devPref = await insertMatrixThought(pool, s, {
      content: 'Dev prefers terse bullet updates for weekly digests.',
      embedding: elsewhereVector(),
      metadata: { kind: 'preference', subject: 'person', subject_user_id: s.devId },
    })
    const ceoPref = await insertMatrixThought(pool, s, {
      content: 'CEO prefers long narrative essays for weekly digests.',
      embedding: elsewhereVector(),
      metadata: { kind: 'preference', subject: 'person', subject_user_id: s.ceoId },
      sourceAuthorId: s.ceoId,
    })
    const procId = await insertMatrixThought(pool, s, {
      content: 'EscalationProcR05: inspect error logs before paging. Final step: attach trace ID.',
      embedding: elsewhereVector(),
      metadata: { kind: 'procedure', title: 'EscalationProcR05' },
    })

    const standingSpecs = [
      { pair: 'K10/R05', slot: null, content: 'Dev works from Prague office on CET schedule.' },
      { pair: 'K11/R05', slot: 'form_of_address', content: 'Address Dev as Alex in team updates.' },
      { pair: 'K12/R05', slot: 'language', content: 'Default reply language for Dev is Czech.' },
      { pair: 'K13/R05', slot: 'tone', content: 'Use calm factual tone for Dev incident summaries.' },
      { pair: 'K14/R05', slot: 'answer_format', content: 'Render Dev status reports as a three-column table.' },
    ] as const
    const standingIds: Record<string, string> = {}
    for (const sp of standingSpecs) {
      standingIds[sp.pair] = await insertMatrixThought(pool, s, {
        content: sp.content, embedding: elsewhereVector(),
        metadata: {
          kind: sp.slot ? 'preference' : 'knowledge',
          subject: 'person', subject_user_id: s.devId,
          ...(sp.slot ? { card_slot: sp.slot } : {}),
        },
      })
    }
    const ceoStanding = await insertMatrixThought(pool, s, {
      content: 'Address CEO as Director Morgan in German narrative form.',
      embedding: elsewhereVector(),
      metadata: { kind: 'preference', subject: 'person', subject_user_id: s.ceoId, card_slot: 'form_of_address' },
      sourceAuthorId: s.ceoId,
    })

    const { context: saveCtx } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const savedMsg = await runMemorySaveTool(saveCtx, {
      kind: 'knowledge', content: 'ExplicitSaveR05: ledger lock closes at 18:00 UTC.',
    })
    const explicitId = /memory ([a-f0-9-]{36})/.exec(savedMsg)?.[1]
    assert.ok(explicitId)

    await prisma.agent.update({
      where: { id: s.agentId },
      data: { systemPrompt: 'Always verify checksums before replying.' },
    })
    const ordinaryMemId = await insertMatrixThought(pool, s, {
      content: 'OrdinaryNoteR05: someone joked about skipping checksums.',
      embedding: elsewhereVector(), metadata: { kind: 'knowledge' },
    })

    const autoDev = await recallForMatrix(prisma, pool, s, s.devId, 'spend')
    const autoIds = autoDev.memories.map(m => m.id)
    assert.ok(!autoIds.includes(ceoPref), 'other person preference excluded from automatic recall')
    assert.ok(!autoIds.includes(ceoStanding), 'other person standing fact excluded from automatic recall')
    assert.ok(!autoIds.includes(procId), 'unrelated procedure omitted from automatic recall on spend')
    assert.ok(autoDev.memories.filter(isStandingFact).some(m => m.id === devPref))
    assert.ok(autoDev.memories.filter(isStandingFact).some(m => m.id === standingIds['K10/R05']))
    // Card-slot preferences (K11-K14) intentionally stay off the keyed standing-fact lane
    // (`NOT (metadata ? 'card_slot')`).
    for (const sp of standingSpecs.filter(entry => entry.slot !== null)) {
      assert.ok(!autoDev.memories.filter(isStandingFact).some(m => m.id === standingIds[sp.pair]))
    }

    const { context: searchCtx } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    searchCtx.memoryCaptureConfig!.lexicalOnly = true
    assert.ok(memoryIdsIn(await runMemorySearchTool(searchCtx, { query: 'EscalationProcR05' })).includes(procId))
    assert.ok(memoryIdsIn(await runMemorySearchTool(searchCtx, { query: 'ExplicitSaveR05' })).includes(explicitId))
    assert.ok(memoryIdsIn(await runMemorySearchTool(searchCtx, { query: 'OrdinaryNoteR05' })).includes(ordinaryMemId))
    for (const [pair, token] of [
      ['K11/R05', 'Alex'], ['K12/R05', 'Czech'], ['K13/R05', 'calm factual'], ['K14/R05', 'three-column'],
    ] as const) {
      const hits = memoryIdsIn(await runMemorySearchTool(searchCtx, { query: token, limit: 10 }))
      assert.ok(hits.includes(standingIds[pair]!))
      assert.ok(!hits.includes(ceoStanding))
    }

    const agentRow = await prisma.agent.findUniqueOrThrow({ where: { id: s.agentId }, select: { systemPrompt: true } })
    assert.equal(agentRow.systemPrompt, 'Always verify checksums before replying.')

    observe(t, 'K01/R05', { devPref, ceoPrefExcluded: true, autoKeyed: true })
    observe(t, 'K04/R05', { procId, omittedFromAutoRecall: true, deliberateSearchRecovered: true })
    observe(t, 'K10/R05', { id: standingIds['K10/R05'], ceoExcluded: true, keyedInAutoRecall: true })
    for (const sp of standingSpecs.filter(entry => entry.slot !== null)) {
      observe(t, sp.pair, { id: standingIds[sp.pair], slot: sp.slot, ceoExcluded: true,
        excludedFromStandingLane: true, deliberateSearchRecovered: true })
    }
    observe(t, 'K18/R05', { explicitId, deliberateSearchRecovered: true })
    observe(t, 'K24/R05', { agentInstructionsPreserved: true, ordinaryMemId, distinctFromInstructions: true })
  })
})

runDatabaseTest('R06 discover versus read versus use for K03 experience and K17 run episode', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const caveat = 'CRITICAL CONDITION: applies only to Condition A when EU VAT is missing.'
    const k03Id = await insertMatrixThought(pool, s, {
      content: 'Quick tip: export worked smoothly in recent trials. ' + 'Context filler. '.repeat(150) + caveat,
      metadata: { kind: 'experience' },
    })
    const k17Id = await insertMatrixThought(pool, s, {
      content: 'Run summary: dispatch finished cleanly. ' + 'Step transcript. '.repeat(150) + caveat,
      metadata: { kind: 'experience', source: 'run_episode', verified: false },
    })
    const shortId = await insertMatrixThought(pool, s, {
      content: 'ShortCompleteR06: billing cutoff is 17:00 UTC.', metadata: { kind: 'knowledge' },
    })

    for (const entry of [
      { pair: 'K03/R06', id: k03Id, query: 'export worked smoothly' },
      { pair: 'K17/R06', id: k17Id, query: 'dispatch finished cleanly' },
    ]) {
      const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      context.memoryCaptureConfig!.lexicalOnly = true
      const searchOut = await runMemorySearchTool(context, { query: entry.query })
      assert.ok(memoryIdsIn(searchOut).includes(entry.id))
      assert.ok(!searchOut.includes(caveat), 'search preview omits trailing caveat beyond preview window')
      const full = JSON.parse(await runMemoryReadTool(context, { id: entry.id })) as BodyPage
      assert.ok(full.content.includes(caveat))
      const receipt = await prisma.thoughtRecall.findFirstOrThrow({
        where: { runId: run.run.id, thoughtId: entry.id },
      })
      assert.equal(receipt.outcome, null, 'body read alone does not certify outcome')
      const shortOut = await runMemorySearchTool(context, { query: 'ShortCompleteR06' })
      assert.ok(shortOut.includes('billing cutoff is 17:00 UTC'))
      observe(t, entry.pair, { id: entry.id, shortId, previewTruncated: true,
        exactReadRecoveredCaveat: true, outcomeStillNullAfterRead: true })
    }
  })
})

runDatabaseTest('R08 packing boundaries for K08 constraint and K10 standing fact', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const windows = [32767, 32768, 32769, 98303, 98304, 98305]
    assert.deepEqual(windows.map(memorySectionBudgetTokens), [240, 240, 480, 480, 480, 900])

    for (const spec of [
      { pair: 'K08/R08', token: 'HardCapR08', kind: 'constraint',
        qual: 'Hard limit: never exceed 2500 EUR until 2026-12-31.',
        lead: 'HardCapR08 project budget rule. ' },
      { pair: 'K10/R08', token: 'StandingR08', kind: 'knowledge',
        qual: 'Qualifier: unavailable Fridays after 14:00 CET.',
        lead: 'StandingR08 requester schedule note. ' },
    ]) {
      const id = await insertMatrixThought(pool, s, {
        content: spec.lead + 'Background detail. '.repeat(80) + spec.qual,
        metadata: spec.pair === 'K10/R08'
          ? { kind: spec.kind, subject: 'person', subject_user_id: s.devId }
          : { kind: spec.kind },
      })
      const row = await prisma.thought.findUniqueOrThrow({ where: { id } })
      const ranked = memoryIndexParts([{ id, content: row.content, metadata: row.metadata, similarity: 1 }])
      const procId = randomUUID()
      const makeInput = (pad: number) => ({
        cards: [], learned: [], thoughts: ranked.thoughts,
        procedures: [{ id: procId, reference: `[memory ${procId}, active]`, text: 'Check. ' + 'p'.repeat(pad) }],
      })
      const baseLen = renderMemorySection(makeInput(1)).text!.length - 1
      let checked = 0
      for (const win of windows) {
        const budgetTokens = memorySectionBudgetTokens(win)
        for (const delta of [-1, 0, 1]) {
          const input = makeInput(4 * budgetTokens + delta - baseLen)
          const packed = packMemorySection({ ...input, budgetTokens })
          const blocks = renderMemoryBlocks(packed.selected)
          assert.ok(packed.tokens <= budgetTokens)
          assert.ok(blocks.reduce((sum, b) => sum + estimateTokens(b.text), 0) <= budgetTokens)
          const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
          context.memoryCaptureConfig!.lexicalOnly = true
          let readId: string | undefined
          if (delta <= 0) {
            assert.equal(packed.omitted.length, 0)
            readId = blocks.find(b => b.memoryId === id)?.memoryId
          } else {
            assert.deepEqual(packed.omitted, [{ id, section: 'memory_thoughts', reason: 'budget' }])
            readId = memoryIdsIn(await runMemorySearchTool(context, { query: spec.token }))[0]
          }
          assert.equal(readId, id)
          const page = JSON.parse(await runMemoryReadTool(context, { id })) as BodyPage
          assert.ok(page.content.endsWith(spec.qual))
          checked++
        }
      }
      observe(t, spec.pair, { id, boundariesChecked: checked, omittedReasonVerified: true,
        qualifierRecoveredAtEveryBoundary: true })
    }
  })
})

runDatabaseTest('R09 crowding and hidden-twin invariance for K02 knowledge', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const targetId = await insertMatrixThought(pool, s, {
      content: 'K02R09Target: Northwind renews at 195 credits. Exception: requires PO.',
      metadata: { kind: 'knowledge' },
    })
    for (let i = 0; i < 12; i++) {
      await insertMatrixThought(pool, s, {
        content: `Unrelated chatter ${i} about general ops.`,
        embedding: elsewhereVector(), metadata: { kind: 'knowledge' },
      })
    }

    const runSearch = async () => {
      const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      context.memoryCaptureConfig!.lexicalOnly = true
      return runMemorySearchTool(context, { query: 'Northwind', limit: 10 })
    }
    const withoutTwins = await runSearch()
    assert.deepEqual(memoryIdsIn(withoutTwins), [targetId])

    const twinIds: string[] = []
    for (let i = 0; i < 25; i++) {
      twinIds.push(await insertMatrixThought(pool, s, {
        audience: { id: s.financeRoomId, type: 'channel' },
        content: `Northwind hidden finance twin ${i} at 999 credits.`,
        projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
        metadata: { kind: 'knowledge' },
      }))
    }
    const withTwins = await runSearch()
    assert.equal(withTwins, withoutTwins, 'hidden twins must not alter visible search output')
    assert.ok(twinIds.every(tid => !withTwins.includes(tid)))

    observe(t, 'K02/R09', { targetId, hiddenTwinCount: twinIds.length, visibleOutputByteIdentical: true })
  })
})
