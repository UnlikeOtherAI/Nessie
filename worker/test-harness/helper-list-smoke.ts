// One helper turn through the real run pipeline, inference from the scripted
// mock provider: an ordinary agent made from Basil's recruit, granted only its
// `lists` access (docs/standards/nessie-recruits.md → "Access"), is asked by a
// person in its project's conversation, loads `ticket_create` and adds an item.
// It proves the admission, the lent tool and the write together; the model's
// words are scripted (`helper-list-add`), so it says nothing of a real model.
//
// Run: DATABASE_URL=… pnpm --filter @nessie/worker exec tsx test-harness/helper-list-smoke.ts
import assert from 'node:assert/strict'

process.env.NESSIE_DB_URL ??= process.env.DATABASE_URL
process.env.NESSIE_MODEL_PROVIDER ??= 'openai'
process.env.NESSIE_MODEL_NAME ??= 'mock-model'
process.env.NESSIE_MODEL_API_KEY ??= 'mock-token'
process.env.OPENAI_API_KEY ??= 'mock-token'

const main = async (): Promise<void> => {
  if (!process.env.DATABASE_URL) throw new Error('Export DATABASE_URL for a migrated database')
  const { createMockLlmServer, loadScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: await loadScenario('helper-list-add') })
  process.env.NESSIE_MODEL_BASE_URL = `${server.url}/v1`

  const { NESSIE_RECRUIT_ACCESS_TOOLS } = await import('@nessie/schemas')
  const { findNessieRecruit, recruitToolPolicy } = await import('@nessie/team-admin')
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('./pipeline.js')
  const pipeline = await startMockPipeline({ workers: 1 })
  const scope = await seedScope(pipeline.prisma, 'helper-list')
  const runIds: string[] = []
  try {
    const basil = findNessieRecruit('basil')
    assert.ok(basil)
    // Basil's hire policy and its `lists` access, as a person's grant leaves it.
    await pipeline.prisma.agent.update({
      data: {
        recruitKey: 'basil',
        toolPolicy: {
          ...recruitToolPolicy(basil),
          ...Object.fromEntries(NESSIE_RECRUIT_ACCESS_TOOLS.lists.map((toolId) => [toolId, true])),
        },
      },
      where: { id: scope.agentId },
    })
    await pipeline.prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
    const seeded = await seedRun(pipeline.prisma, scope, 'Can you put milk on the list? Ella asked for it.')
    runIds.push(seeded.runId)
    await pipeline.enqueueRun(seeded.payload)
    const terminal = await pipeline.waitForTerminalRuns(runIds, 120_000)
    assert.equal(terminal.get(seeded.runId), 'completed')

    const calls = await pipeline.prisma.toolCall.findMany({
      select: { success: true, toolName: true }, where: { runId: seeded.runId },
    })
    assert.deepEqual(calls.map((call) => `${call.toolName}:${call.success}`).sort(),
      ['ticket_create:true', 'tool_catalog:true'], 'loaded, then added')
    const added = await pipeline.prisma.task.findFirst({
      where: { projectId: scope.projectId, title: 'Milk, 2 l (Ella asked)' },
    })
    assert.ok(added, 'the item is on the project’s list')
    assert.equal(added.createdByUserId, scope.userId, 'added for the person who asked')
    console.log(`[helper-list-smoke] PASS: run ${seeded.runId} added ticket ${added.id} on board ${added.boardId}`)
  } finally {
    await cleanupScope(pipeline.prisma, pipeline.pool, scope, runIds)
    await pipeline.stop()
    await server.close()
  }
}

main().catch((error: unknown) => {
  console.error('[helper-list-smoke] FAIL:', error instanceof Error ? error.stack : error)
  process.exit(1)
})
