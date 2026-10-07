import assert from 'node:assert/strict'
import test from 'node:test'
import { readRunGoalAssignment } from './context-assignment.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

for (const kind of ['ordinary root', 'generic helper', 'policy trial']) {
  test(`${kind} sharing a technical envelope does not require a Goal owner`, async () => {
    let reads = 0
    const deps = { prisma: { run: { findUniqueOrThrow: () => {
      reads += 1
      return Promise.resolve({ goalOwnerKind: null, goalOwnerId: null })
    } } } } as unknown as ExecutionDependencies
    const context = { run: { id: kind, goalOwnerId: null, goalBudgetRootRunId: 'technical-root' } } as RunContext
    const result = await readRunGoalAssignment(deps, {} as RunExecuteJobPayload, context)
    assert.equal(result, null)
    assert.equal(reads, 1)
  })
}
