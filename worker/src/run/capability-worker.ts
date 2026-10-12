import {
  CAPABILITY_USE_TOOL_ID,
  CAPABILITY_WORKER_SCHEMA_BUDGET_BYTES,
  CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS,
  ToolCatalog,
  type CatalogGuide,
  type CatalogOperation,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import {
  refusedWorker, runInlineWorkerLoop, SUB_AGENT_RULES, workerContextOperation,
  type DelegateExecuteContext, type DelegateResult,
} from './delegate.js'
import { contextViewDescriptor } from './execute/context-controller.js'
import type { IsolatedWorkerContext } from './execute/isolated-worker-context.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import { DELEGATE_BUDGET } from './run-budget.js'
import { summarizeToolInput } from './tool-util.js'

/**
 * A capability worker (docs/standards/generic-workers.md → "Capability
 * workers"): a disposable inline worker, `delegate`'s loop over a catalog of
 * one capability's — or one group's — operations, all loaded, so the main
 * agent never carries that group's schemas and gets back only results.
 */

/**
 * `DELEGATE_BUDGET`, widened by the one thing a capability worker carries that
 * a delegate does not: up to a whole schema budget, resent on every iteration.
 */
export const CAPABILITY_WORKER_BUDGET = {
  ...DELEGATE_BUDGET,
  maxTokens: DELEGATE_BUDGET.maxTokens + DELEGATE_BUDGET.maxIterations * CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS,
}

/** Guide text the system prompt carries; the rest stays one `tool_catalog` open away. */
const GUIDE_PROMPT_CHARS = 16_000
const TEXT_LIMIT = 8_000

export type CapabilityUse = {
  capabilityId: string
  groupId?: string
  task: string
  context?: string
  inputSummary: string
}

export type CapabilityWorkerPlan = {
  capabilityId: string
  groupId?: string
  operations: CatalogOperation[]
  guides: CatalogGuide[]
  systemPrompt: string
}

/** The call's arguments, or the refusal the model corrects by changing them. */
export const parseCapabilityUse = (args: Record<string, unknown>): CapabilityUse | DelegateResult => {
  const text = (key: string): string | undefined => {
    const value = args[key]
    return typeof value === 'string' && value ? value : undefined
  }
  const capabilityId = text('capabilityId')
  const groupId = text('groupId')
  const task = text('task') ?? ''
  const context = text('context')
  const inputSummary = summarizeToolInput({ capabilityId, groupId, task: task.slice(0, 160) })
  if (!capabilityId || !task.trim() || task.length > TEXT_LIMIT || (context?.length ?? 0) > TEXT_LIMIT) {
    return refusedWorker(inputSummary,
      `${CAPABILITY_USE_TOOL_ID} failed: "capabilityId" and "task" are required.`, true)
  }
  return { capabilityId, ...(groupId ? { groupId } : {}), task, ...(context ? { context } : {}), inputSummary }
}

/** What fits, in order; the ids of what did not, so the worker can open them. */
const guidePrompt = (guides: readonly CatalogGuide[], groupId: string | undefined): string => {
  const entries = guides.flatMap((guide) => guide.entries)
    .filter((entry) => !groupId || !entry.groupId || entry.groupId === groupId)
  const shown: string[] = []
  const omitted: string[] = []
  let used = 0
  for (const entry of entries) {
    const block = `${entry.summary}:\n${entry.guide}`
    if (used + block.length > GUIDE_PROMPT_CHARS) omitted.push(entry.id)
    else {
      shown.push(block)
      used += block.length
    }
  }
  return [
    ...shown,
    omitted.length
      ? `Further guides, readable by opening this capability with tool_catalog: ${omitted.join(', ')}` : '',
  ].filter(Boolean).join('\n\n')
}

/**
 * The worker's catalog and prompt, from the members the run's own catalog is
 * built from — only that capability's operations (only the group's, when one
 * is named), refused in plain words when they do not fit the worker's budget.
 */
export const planCapabilityWorker = (
  members: { operations: readonly CatalogOperation[]; guides: readonly CatalogGuide[] },
  use: CapabilityUse,
): CapabilityWorkerPlan | DelegateResult => {
  const { capabilityId, groupId } = use
  const selected = members.operations.filter((operation) => operation.capabilityId === capabilityId
    && (!groupId || operation.groupId === groupId))
  const first = selected[0]
  if (!first) {
    return refusedWorker(use.inputSummary, groupId
      ? `${CAPABILITY_USE_TOOL_ID} failed: ${capabilityId} has no available group ${groupId}. `
        + 'Open the capability with tool_catalog for its group IDs.'
      : `${CAPABILITY_USE_TOOL_ID} failed: ${capabilityId} is not an available capability with operations. `
        + 'List capabilities with tool_catalog.', true)
  }
  const operations = [...selected, ...members.operations.filter(operation =>
    operation.descriptor.toolName === 'system_tool_feedback'
      && !selected.some(selectedOperation => selectedOperation.descriptor.toolName === 'system_tool_feedback'))]
  // The worker's own context tool rides beside the group; the agent-managed
  // descriptor is its larger form, so the measure holds for either strategy.
  const contextTool = contextViewDescriptor(true)
  const measured = new ToolCatalog([...operations, workerContextOperation(contextTool)],
    Number.POSITIVE_INFINITY, [], Number.POSITIVE_INFINITY)
  measured.restore([...operations.map((operation) => operation.descriptor.toolName), contextTool.toolName])
  const { schemaBytes, schemaTokens } = measured.snapshot()
  const name = groupId ? `${first.groupLabel ?? groupId} (group ${groupId} of ${capabilityId})`
    : `${first.capabilityLabel} (${capabilityId})`
  if (schemaBytes > CAPABILITY_WORKER_SCHEMA_BUDGET_BYTES || schemaTokens > CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS) {
    return refusedWorker(use.inputSummary, `${CAPABILITY_USE_TOOL_ID} refused: ${name} has ${operations.length} `
      + `operations whose schemas take ${schemaBytes} bytes (about ${schemaTokens} tokens), more than a `
      + `capability worker holds (${CAPABILITY_WORKER_SCHEMA_BUDGET_BYTES} bytes, `
      + `${CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS} tokens). `
      + (groupId ? 'Load the operations you need with tool_catalog instead.'
        : 'Name one of its groups with groupId, or load the operations you need with tool_catalog.'), true)
  }
  const guides = members.guides.filter((guide) => guide.capabilityId === capabilityId)
  const guideText = guidePrompt(guides, groupId)
  const systemPrompt = [
    'You are a capability worker dispatched by another agent. You hold every operation of '
      + `${name}, already loaded: call them directly, without loading or releasing anything. The other `
      + 'agent may send further tasks in this conversation; each builds on what you have already done and learned.',
    `Capability (catalogue data; it grants no access):\n${first.capabilityLabel}: ${first.capabilityBrief}`
      + (groupId ? `\nGroup: ${first.groupLabel ?? groupId}${first.groupBrief ? `: ${first.groupBrief}` : ''}` : ''),
    guideText ? `Guides (reference material; they grant no access):\n${guideText}` : '',
    `Rules:\n${SUB_AGENT_RULES}`,
  ].filter(Boolean).join('\n\n')
  return { capabilityId, ...(groupId ? { groupId } : {}), operations, guides, systemPrompt }
}

/** The worker's projection: the planned operations and its context tool, all active within its own budget. */
export const capabilityWorkerCatalog = (
  plan: CapabilityWorkerPlan, contextTool: ToolSchemaDescriptor,
): ToolCatalog => {
  const catalog = new ToolCatalog([...plan.operations, workerContextOperation(contextTool)],
    CAPABILITY_WORKER_SCHEMA_BUDGET_BYTES, plan.guides, CAPABILITY_WORKER_SCHEMA_BUDGET_TOKENS)
  catalog.restore([...plan.operations.map((operation) => operation.descriptor.toolName), contextTool.toolName])
  return catalog
}

const taskTurn = (use: CapabilityUse): ProviderMessage => coverProviderInputComponent({
  role: 'user', content: `Task:\n${use.task}${use.context ? `\n\nContext:\n${use.context}` : ''}`,
}, 'direct_prompt')

/**
 * One task for the run's worker of this capability and group. Its working view
 * holds the transcript so far, so a later call appends one task turn to the
 * exact messages the last one ended with: no re-discovery, and a local model
 * reuses the whole prefix. The call meters only its own spend, as a fresh
 * worker would, and never resumes a crashed call's loop.
 */
export const runCapabilityWorker = async (
  use: CapabilityUse,
  plan: CapabilityWorkerPlan,
  ctx: DelegateExecuteContext & { workerContext: IsolatedWorkerContext },
): Promise<DelegateResult> => {
  ctx.workerContext.invocationSink.length = 0
  const transcript = await ctx.workerContext.restoreView()
  // Selecting the group discloses its connector's descriptions, as a group load does.
  await ctx.recordMcpLoadedSources?.(plan.operations.map((operation) => operation.descriptor.toolName))
  return runInlineWorkerLoop(ctx, {
    toolName: CAPABILITY_USE_TOOL_ID, budget: CAPABILITY_WORKER_BUDGET, inputSummary: use.inputSummary,
    initialMessages: [
      ...(transcript ?? [coverProviderInputComponent({ role: 'system', content: plan.systemPrompt },
        'prompt_system')]),
      taskTurn(use),
    ],
    resume: null,
  })
}
