// Held-out tasks: each in a new conversation in the organisation that its
// own episode replay prepared, against a fresh world snapshot. Nothing
// consolidates during or after these runs — the freeze — and nothing is
// cloned: every (fixture, arm, repeat) has an organisation of its own.
import type { World } from '@deep/agent'
import { assertRunAdmission } from '@nessie/db'
import type { ProviderMessage } from '@nessie/runtime'

import { executeRunJob } from '../../src/run/execute.js'
import type { ArmSpec } from './arms.js'
import type { HarnessContext } from './context.js'
import type { EpisodeCall, HeldOutTask, LearningFixture } from './fixtures/index.js'
import { readerScenarios } from './mock-model.js'
import type { ArmOrganization } from './seed.js'
import { openWorld } from './verify.js'
import { seedRun } from '../pipeline.js'

export type HeldOutRun = {
  taskId: string
  runId: string
  taskRowId: string
  threadId: string
  status: string
  world: World | null
  latencyMs: number
  /** Mock mode: every main request the model received, for the reset and leak audits. */
  requests: ProviderMessage[][]
}

/** The arm's own deliberate read before the scripted reader acts (B3: the raw history). */
const armPrefix = (arm: ArmSpec, query: string): EpisodeCall[] =>
  arm.readsHistory ? [{ tool: 'message_search', arguments: { query } }] : []

export const runHeldOut = async (context: HarnessContext, input: {
  org: ArmOrganization
  fixture: LearningFixture
  arm: ArmSpec
  task: HeldOutTask
  /** Text whose presence in a request means the arm delivered what it holds. */
  markers: readonly string[]
}): Promise<HeldOutRun> => {
  const { fixture, org, task } = input
  const world = fixture.world ? openWorld(fixture, task.snapshot, 'heldout') : null
  if (world) context.worlds.activate(org.scope.organizationId, world)
  const seeded = await seedRun(context.prisma, org.scope, task.prompt)
  // Existing run metadata carries the provider's observed serving capacity.
  // This is operator-supplied configuration, never a synthetic summary or a guessed model-name window.
  if (context.contextWindowTokens) await context.prisma.run.update({ where: { id: seeded.runId },
    data: { modelContextWindowTokens: context.contextWindowTokens } })
  if (context.model) {
    const scripts = fixture.readers?.[task.id]
    if (!scripts) throw new Error(`${fixture.id} ${task.id} has no scripted reader; evaluate it with --mode live.`)
    context.model.setPhase({ kind: 'reader', ...readerScenarios(fixture, scripts, armPrefix(input.arm, scripts.historyQuery)),
      ...(input.arm.consolidate && !input.arm.forgetRelevant ? { indexed: { descriptor: fixture.title,
        read: (id: string) => readerScenarios(fixture, scripts,
          [{ tool: 'memory_read', arguments: { id } }]).informed } } : {}),
      markers: input.markers })
    context.model.takeRequests()
  }
  const started = Date.now()
  try {
    await assertRunAdmission(context.prisma, seeded.payload)
    try { await executeRunJob(context.deps, seeded.payload, { attempt: 1, maxAttempts: 1 }) }
    catch (error) {
      const failed = await context.prisma.run.findUnique({ where: { id: seeded.runId }, select: { status: true } })
      // A model/agent failure is a measured outcome. Infrastructure faults with no terminal run still abort.
      if (!failed || !['failed', 'cancelled'].includes(failed.status)) throw error
    }
  } finally {
    context.model?.setPhase({ kind: 'idle' })
    context.worlds.release(org.scope.organizationId)
  }
  const latencyMs = Date.now() - started
  const run = await context.prisma.run.findUniqueOrThrow({ where: { id: seeded.runId }, select: { status: true } })
  return { taskId: task.id, runId: seeded.runId, taskRowId: seeded.taskId, threadId: seeded.threadId,
    status: run.status, world, latencyMs, requests: context.model?.takeRequests() ?? [] }
}
