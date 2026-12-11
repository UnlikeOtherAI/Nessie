import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { estimateTokens } from '../../src/run/context-management.js'
import { memorySectionBudgetTokens, packMemorySection, renderMemoryBlocks,
  renderMemorySection } from '../../src/run/execute/memory-budget.js'
import { memoryIndexParts } from '../../src/run/execute/memory-index.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, withSeed } from './memory-gating-fixture.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('K02/R08 recovers the exact renewal exception at every packing boundary', async t => {
  await withSeed(t, async (prisma, pool, seed) => {
    const asker = { live: true, userId: seed.devId }
    const room = devRoom(seed)
    const writer = await toolRun(prisma, pool, seed, room, asker)
    const save = async (content: string) => {
      const receipt = await runMemorySaveTool(writer.context, { kind: 'knowledge', content })
      const id = /memory ([a-f0-9-]{36})/.exec(receipt)?.[1]
      assert.ok(id)
      const row = await prisma.thought.findUniqueOrThrow({ where: { id } })
      assert.equal(row.content, content)
      return { id, content, metadata: row.metadata, similarity: 1 }
    }
    const qualification = 'Exception: the rate applies only after a signed audit.'
    const other = await save('Alder Northe renews at 205 credits after written notice.')
    const target = await save('Alder North renews at 105 credits. ' + 'Annual review on file. '.repeat(100) + qualification)
    const reference = '[memory ' + target.id + ']'
    const windows = [32767, 32768, 32769, 98303, 98304, 98305]
    assert.deepEqual(windows.map(memorySectionBudgetTokens), [240, 240, 480, 480, 480, 900])
    const ranked = memoryIndexParts([other, target])
    const procedureId = randomUUID()
    const inputs = (padding: number) => ({ cards: [], learned: [], thoughts: ranked.thoughts,
      procedures: [{ id: procedureId, reference: '[memory ' + procedureId + ', active]',
        text: 'Review all selected records. ' + 'x'.repeat(padding) }] })
    const baseLength = renderMemorySection(inputs(1)).text!.length - 1
    const observations = []
    for (const window of windows) {
      const budgetTokens = memorySectionBudgetTokens(window)
      for (const delta of [-1, 0, 1]) {
        const input = inputs(4 * budgetTokens + delta - baseLength)
        assert.equal(renderMemorySection(input).text!.length, 4 * budgetTokens + delta)
        const packed = packMemorySection({ ...input, budgetTokens })
        const blocks = renderMemoryBlocks(packed.selected)
        assert.ok(packed.tokens <= budgetTokens)
        const blockTokens = blocks.reduce((sum, block) => sum + estimateTokens(block.text), 0)
        assert.ok(blockTokens <= budgetTokens)
        assert.ok(packed.text?.includes(other.content))
        assert.ok(!packed.text.includes(qualification))
        const reader = await toolRun(prisma, pool, seed, room, asker)
        reader.context.memoryCaptureConfig!.lexicalOnly = true
        let readId: string | undefined
        if (delta <= 0) {
          assert.ok(packed.text.includes('... ' + reference))
          const block = blocks.find(entry => entry.memoryId === target.id)
          assert.ok(block?.text.endsWith('... ' + reference))
          readId = block.memoryId
        } else {
          assert.ok(!packed.text.includes(reference))
          assert.ok(!blocks.some(entry => entry.memoryId === target.id))
          assert.deepEqual(packed.omitted, [{ id: target.id, section: 'memory_thoughts', reason: 'budget' }])
          const search = await runMemorySearchTool(reader.context, { query: 'Alder', limit: 10 })
          assert.ok(memoryIdsIn(search).includes(other.id))
          const matches = search.split('\n\n').filter(hit => hit.includes('\nAlder North renews'))
          assert.equal(matches.length, 1)
          assert.ok(!matches[0]!.includes(qualification))
          readId = memoryIdsIn(matches[0]!)[0]
        }
        assert.equal(readId, target.id)
        assert.ok(readId)
        const page = JSON.parse(await runMemoryReadTool(reader.context, { id: readId }))
        assert.equal(page.id, target.id)
        assert.equal(page.content, target.content)
        assert.equal(page.nextOffset, null)
        const proof = reader.sink.admittedVersions!().find(source => source.kind === 'thought' && source.id === page.id)
        assert.ok(proof?.hash)
        await authorizeMemorySource({ prisma, searchConfig: { pool, modelClient: reader.context.memoryCaptureConfig!.modelClient } } as never,
          { actorContext: reader.context.actorContext } as never, reader.run, proof)
        observations.push({ window, budgetTokens, delta, groupedTokens: packed.tokens, blockTokens,
          locator: delta > 0 ? 'lexical search' : 'packed reference', readId, versionHash: proof.hash })
      }
    }
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K02/R08', observations: {
      otherId: other.id, correctId: target.id, qualification, measurements: observations,
    } }))
  })
})
