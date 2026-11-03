import assert from 'node:assert/strict'
import test from 'node:test'
import { createTaskSetForActor } from '../src/task-set-write.js'

test('annotated output refuses missing XLSX worksheet/header before any processor or database operation', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const input = { name: 'Research', objective: 'Review company', instructions: 'Keep evidence',
    processor: { provider: 'deepseek', model: 'deepseek-flash' },
    output: { kind: 'spreadsheet' as const, spaceId: id, fields: {}, appendToSource: true } }
  const deps = {} as Parameters<typeof createTaskSetForActor>[0]
  const actor = {} as Parameters<typeof createTaskSetForActor>[1]
  for (const source of [null,
    { kind: 'document' as const, pageId: id, versionId: id, format: 'csv' as const, selection: {} },
    { kind: 'document' as const, pageId: id, versionId: id, format: 'xlsx' as const, selection: { sheet: 'Outlets' } },
  ]) {
    await assert.rejects(createTaskSetForActor(deps, actor, { ...input, source }),
      (error: unknown) => error instanceof Error && 'code' in error && error.code === 'TASK_SET_OUTPUT_SOURCE')
  }
})
