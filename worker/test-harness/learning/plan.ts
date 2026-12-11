import { AgentEffortSchema, DEFAULT_AGENT_EFFORT, RunExecuteJobPayloadSchema, type AgentEffort } from '@nessie/schemas'
import { z } from 'zod'

import { ARM_IDS, type ArmSpec } from './arms.js'
import type { HarnessMode } from './context.js'
import type { LearningFixture } from './fixtures/index.js'
import type { PreparedArm } from './harness.js'
import type { AgentModel } from './seed.js'

const armKeySchema = z.object({
  fixtureId: z.string().min(1), armId: z.enum(ARM_IDS), repeat: z.number().int().positive(),
})
const id = z.string().uuid()
const preparedArmSchema = armKeySchema.extend({
  taskId: z.string().min(1),
  org: armKeySchema.extend({
    scope: z.object({ agentId: id, channelId: id, organizationId: id, projectId: id, teamId: id, userId: id }),
    connector: z.object({ instanceId: id, registryEntryIds: z.record(id) }).nullable(),
    goldSkill: z.object({ skillId: id, categoryId: id, authorUserId: id }).nullable(),
  }),
  episodeRuns: z.array(z.object({
    episodeId: z.string(), runId: id, threadId: id, payload: RunExecuteJobPayloadSchema,
    toolNames: z.array(z.string()), messageIds: z.array(z.string()),
  })),
})
export const FEEDBACK_WRITER_COMPLETION_CAP = 3_200
const preparedPlanSchema = z.object({
  version: z.literal(1), mode: z.enum(['mock', 'live']), variant: z.number().int().optional(),
  reader: z.object({ model: z.string().min(1), effort: AgentEffortSchema }),
  writerMaxCompletionTokens: z.literal(FEEDBACK_WRITER_COMPLETION_CAP).optional(),
  feedbackWriterRevision: z.string().regex(/^[a-f0-9]{40}$/u).optional(),
  prepared: z.array(preparedArmSchema),
}).refine(plan => (plan.writerMaxCompletionTokens === undefined) === (plan.feedbackWriterRevision === undefined),
  'Feedback writer plans require both the completion cap and the source revision.')
export type PreparedPlan = z.infer<typeof preparedPlanSchema>

type ArmKey = z.infer<typeof armKeySchema>
type RowKey = ArmKey & { taskId: string }
type Assignment = { fixture: LearningFixture; arm: ArmSpec; repeat: number; taskId: string }

const armKey = ({ fixtureId, armId, repeat }: ArmKey) => JSON.stringify([fixtureId, armId, repeat])
const rowKey = ({ fixtureId, taskId, armId, repeat }: RowKey) => JSON.stringify([fixtureId, taskId, armId, repeat])

export const learningAssignments = (
  fixtures: readonly LearningFixture[], arms: readonly ArmSpec[], repeats: number,
): Assignment[] => {
  const assignments: Assignment[] = []
  const keys = new Set<string>()
  for (const fixture of fixtures) for (const arm of arms) for (let repeat = 1; repeat <= repeats; repeat += 1) {
    if (fixture.onlyArms && !fixture.onlyArms.includes(arm.id)) continue
    for (const task of fixture.heldOut) {
      const key = rowKey({ fixtureId: fixture.id, armId: arm.id, repeat, taskId: task.id })
      if (keys.has(key)) throw new Error(`Duplicate learning assignment ${key}.`)
      keys.add(key)
      assignments.push({ fixture, arm, repeat, taskId: task.id })
    }
  }
  return assignments
}

export const readPreparedPlan = (raw: unknown, assignments: readonly Assignment[]) => {
  const plan = Array.isArray(raw) ? null : preparedPlanSchema.parse(raw)
  const prepared = plan ? plan.prepared : z.array(preparedArmSchema).parse(raw)
  const keys = assignments.map(({ fixture, arm, repeat, taskId }) =>
    rowKey({ fixtureId: fixture.id, armId: arm.id, repeat, taskId }))
  const expected = new Set(keys)
  const rows = new Map<string, PreparedArm>()
  const organizations = new Set<string>()
  for (const row of prepared) {
    const key = rowKey(row)
    if (!expected.has(key)) throw new Error(`Unexpected assignment in prepared plan ${key}.`)
    if (rows.has(key)) throw new Error(`Duplicate assignment in prepared plan ${key}.`)
    if (armKey(row.org) !== armKey(row)) throw new Error(`Organisation does not match prepared assignment ${key}.`)
    if (organizations.has(row.org.scope.organizationId)) throw new Error(`Organisation reused in prepared plan ${key}.`)
    rows.set(key, row)
    organizations.add(row.org.scope.organizationId)
  }
  return { plan, prepared: keys.map((key) => {
    const row = rows.get(key)
    if (!row) throw new Error(`Missing assignment in prepared plan ${key}.`)
    return row
  }) }
}

export const resolveLearningReader = (selection: {
  mode: HarnessMode; variant?: number; model?: string; effort?: string
}, plan: PreparedPlan | null | undefined): { model: string; effort: AgentEffort | undefined } => {
  const effort = AgentEffortSchema.optional().parse(selection.effort)
  if (plan === null && effort !== undefined) throw new Error('Prepare a new plan to use --effort.')
  if (plan) {
    if (plan.mode !== selection.mode || plan.variant !== selection.variant) {
      throw new Error('Prepared plan mode and fixture variant must match the evaluation.')
    }
    if (selection.model !== undefined && selection.model !== plan.reader.model) {
      throw new Error('--model does not match the prepared plan.')
    }
    if (effort !== undefined && effort !== plan.reader.effort) throw new Error('--effort does not match the prepared plan.')
    return plan.reader
  }
  return { model: selection.model ?? 'mock-model', effort: plan === null ? undefined : effort ?? DEFAULT_AGENT_EFFORT }
}

export const resolveLearningWriterCap = (selected: boolean | undefined, plan: PreparedPlan | null | undefined) => {
  if (selected && plan !== undefined && !plan?.writerMaxCompletionTokens) {
    throw new Error('Prepare a new plan to use --feedback-writer-cap.')
  }
  return plan?.writerMaxCompletionTokens ?? (selected ? FEEDBACK_WRITER_COMPLETION_CAP : undefined)
}

type PreparedAgent = {
  id: string; organizationId: string | null; provider: string | null; model: string | null; effort: AgentEffort
}

export const assertPreparedAgents = (prepared: readonly PreparedArm[], agents: readonly PreparedAgent[],
  expectedModel: AgentModel | undefined, effort: AgentEffort | undefined): void => {
  const agentsById = new Map(agents.map(agent => [agent.id, agent]))
  for (const row of prepared) {
    const agent = agentsById.get(row.org.scope.agentId)
    if (!agent || agent.organizationId !== row.org.scope.organizationId) {
      throw new Error(`Prepared agent is missing from its organisation for ${rowKey(row)}.`)
    }
    if (expectedModel && (agent.provider !== expectedModel.provider || agent.model !== expectedModel.model)) {
      throw new Error(`Prepared agent model differs from the evaluation reader for ${rowKey(row)}.`)
    }
    if (effort !== undefined && agent.effort !== effort) {
      throw new Error(`Prepared agent effort differs from the evaluation reader for ${rowKey(row)}.`)
    }
  }
}
