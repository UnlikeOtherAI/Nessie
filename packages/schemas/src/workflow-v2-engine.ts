import { WorkflowClassifierConfigSchema, type WorkflowClassifierConfig } from './workflow-classifier.js'
import { workflowOrder, type WorkflowGraphV2, type WorkflowTicketPlan, type WorkflowNodeV2, type WorkflowEdgeV2,
  type WorkflowBindingV2, type WorkflowTriggerV2, type ScenarioModelPlan } from './workflow-v2.js'

export type WorkflowNodeResult = {
  state: 'running' | 'waiting' | 'skipped' | 'completed' | 'failed' | 'reconciling'
  outcome?: string
  output?: unknown
  requiredState?: WorkflowEdgeV2['requiredState']
  route?: string
  recovery?: 'retry' | 'reauthorize' | 'verify_original_attempt'
  deploymentStamp?: string
  deployed?: boolean
  stopped?: boolean
}
export type WorkflowCursor = {
  children?: Record<string, { revisionId: string; graph: WorkflowGraphV2; cursor: WorkflowCursor }>
  retries?: Record<string, number>
  unitRetries?: Record<string, Record<string, number>>
  incident?: { code: string; recovery: 'retry' | 'reauthorize' | 'verify_original_attempt' }
  decisions?: { nodeId: string; outcome: 'approved' | 'changes'; actorId: string; version: number; decidedAt: string }[]
  plan?: WorkflowTicketPlan
  consumedProjectIds?: string[]
  results: Record<string, WorkflowNodeResult>
  loops: Record<string, number>
}
/** Approval targets come only from the server's pinned graphs and durable receipts. */
export function workflowSteps(graph: WorkflowGraphV2, cursor: WorkflowCursor, prefix = '') {
  const steps = new Map<string, { node: WorkflowNodeV2; cursor: WorkflowCursor }>()
  for (const node of graph.nodes) {
    const path = prefix + node.id
    steps.set(path, { node, cursor })
    const child = cursor.children?.[node.id]
    if (child && node.type === 'subworkflow' && child.revisionId === node.revisionId)
      for (const [id, step] of workflowSteps(child.graph, child.cursor, path + '/')) steps.set(id, step)
  }
  return steps
}

type EdgeState = 'pending' | 'pruned' | 'satisfied' | 'failed'

function edgeState(edge: WorkflowEdgeV2, cursor: WorkflowCursor): EdgeState {
  const result = cursor.results[edge.from]
  if (!result || !['skipped', 'completed', 'failed'].includes(result.state)) return 'pending'
  if (result.state === 'failed') return 'failed'
  if (result.state === 'skipped' || result.stopped || edge.outcome && (result.route ?? result.outcome) !== edge.outcome) return 'pruned'
  return !edge.requiredState || edge.requiredState === 'completed' || edge.requiredState === result.requiredState ||
    edge.requiredState === 'deployed' && result.deployed
    ? 'satisfied' : 'pending'
}

export function waitingForEvidence(graph: WorkflowGraphV2, cursor: WorkflowCursor): boolean {
  return graph.edges.some(edge => edge.requiredState && edge.requiredState !== 'completed' &&
    !cursor.results[edge.to] && cursor.results[edge.from]?.state === 'completed' && edgeState(edge, cursor) === 'pending') ||
    Object.values(cursor.children ?? {}).some(child => waitingForEvidence(child.graph, child.cursor))
}

export function workflowJoin(node: WorkflowNodeV2, states: EdgeState[]) {
  if (!states.length) return 'ready'
  const count = states.filter(s => s === 'satisfied').length
  const pending = states.includes('pending')
  switch (node.joinMode ?? 'all_active') {
    case 'any': if (count) return 'ready'; break
    case 'quorum': if (count >= node.quorum!) return 'ready'; break
    case 'all': if (count === states.length) return 'ready'; break
    case 'settled': if (!pending && states.some(s => s !== 'pruned')) return 'ready'; break
    case 'all_active': if (!pending && count && !states.includes('failed')) return 'ready'
  }
  return pending ? 'waiting' : 'pruned'
}

/** A single reservation pass. Persist the cursor before sending work to other processes. */
export function reserveWorkflowWave(graph: WorkflowGraphV2, cursor: WorkflowCursor, event: WorkflowTriggerV2['kind']) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const ready: WorkflowNodeV2[] = []
  for (const key of workflowOrder([...nodes.keys()], graph.edges)) {
    if (Object.hasOwn(cursor.results, key)) continue
    const node = nodes.get(key)!
    const incoming = graph.edges.filter(e => e.to === key)
    const decision = node.type === 'trigger' && node.trigger.kind !== event ? 'pruned'
      : workflowJoin(node, incoming.map(edge => edgeState(edge, cursor)))
    if (decision === 'waiting') continue
    if (decision === 'pruned') cursor.results[key] = { state: 'skipped', outcome: 'dead_path' }
    else {
      cursor.results[key] = { state: 'running' }
      ready.push(node)
    }
  }
  return ready
}

/** Return only at a wave boundary. Never erase a concurrent in-flight receipt. */
export function applyWorkflowReturns(graph: WorkflowGraphV2, cursor: WorkflowCursor) {
  if (Object.values(cursor.results).some(r => r.state === 'running' || r.state === 'reconciling')) return
  for (const loop of graph.loops) {
    const source = cursor.results[loop.returnFromNodeId]
    if (source?.state !== 'completed' || source.outcome !== loop.outcome) continue
    const iteration = cursor.loops[loop.loopId] ?? 1
    cursor.loops[loop.loopId] = iteration
    if (iteration >= loop.maxIterations) continue
    cursor.loops[loop.loopId] = iteration + 1
    const reset = new Set([loop.entryNodeId, ...loop.invalidateNodesOnReturn])
    for (const key of workflowOrder(graph.nodes.map(n => n.id), graph.edges)) {
      if (reset.has(key) || graph.edges.some(e => e.to === key && reset.has(e.from))) {
        reset.add(key)
        delete cursor.results[key]
        delete cursor.children?.[key]
      }
    }
  }
}

export function matchesWorkflowTrigger(filter: WorkflowTriggerV2, event: WorkflowTriggerV2) {
  return Object.entries(filter).every(([key, value]) => key === 'regressionOnNewSha'
    || value === (event as Record<string, unknown>)[key])
}

export function resolveWorkflowBinding<T extends { selector: WorkflowBindingV2 }>(
  bindings: T[], facts: WorkflowBindingV2,
) {
  const matches = bindings.filter(({ selector }) => Object.entries(selector).every(([k, v]) =>
    k === 'trigger' ? !!facts.trigger && matchesWorkflowTrigger(selector.trigger!, facts.trigger)
      : Array.isArray(v) ? v.every(label => facts.labels?.includes(label)) : v === facts[k as keyof WorkflowBindingV2]))
  const rank = ({ selector: s }: T) => s.ticketId ? 4 : s.boardId ? s.ticketType ? 3 : 2 : s.projectId ? 1 : 0
  matches.sort((a, b) => rank(b) - rank(a))
  if (matches[1] && rank(matches[0]!) === rank(matches[1])) throw new Error('AMBIGUOUS_WORKFLOW_BINDING')
  return matches[0] ?? null
}

export type WorkflowEvaluator = (expression: string) => Promise<boolean>
export async function evaluateWorkflowGate(
  node: WorkflowNodeV2, test: WorkflowEvaluator,
): Promise<WorkflowNodeResult | null> {
  if (node.when && !await test(node.when)) return { state: 'skipped' }
  if (node.waitUntil && !await test(node.waitUntil)) return { state: 'waiting' }
  if (node.assert && !await test(node.assert)) return { state: 'failed', outcome: 'assertion_failed' }
  if (node.type === 'trigger') return { state: 'completed' }
  if (node.type !== 'gate') return null
  for (const entry of node.cases) if (await test(entry.match)) return { state: 'completed', outcome: entry.outcome }
  return { state: 'completed', outcome: node.defaultOutcome }
}

export async function selectWorkflowScenario(plan: ScenarioModelPlan, test: WorkflowEvaluator) {
  for (const candidate of plan.scenarios)
    if (candidate.isDefault || await test(candidate.match!)) return candidate
  throw new Error('DEFAULT_SCENARIO_REQUIRED')
}

export async function resolveWorkflowModels(plan: ScenarioModelPlan, input: {
  test: WorkflowEvaluator
  quota: (model: string) => 'available' | 'unknown' | 'exhausted'
  family: (model: string) => string | undefined
  effort: (model: string) => string | undefined
  upstream: Record<string, string[]>
}) {
  const scenario = await selectWorkflowScenario(plan, input.test)
  const selected = new Set<string>()
  const rails = plan.guardRails
  const participants = scenario.participants.map(({ fallbacks, ...primary }) => {
    const available = [primary, ...fallbacks].filter(p => input.quota(p.model) !== 'exhausted')
    const choice = available.find(p => rails.mode === 'warn' ||
      ((!rails.requireDistinctModels || !selected.has(p.model)) && rails.crossFamilyAgainstStepIds.every(id =>
        input.family(p.model) && input.upstream[id]?.every(other => input.family(other) !== input.family(p.model)))))
      ?? available[0]
    if (!choice) throw new Error('QUOTA_EXHAUSTED')
    selected.add(choice.model)
    const effort = choice.effort === 'inherit' ? input.effort(choice.model) : choice.effort
    if (!effort) throw new Error('MODEL_PREFERENCE_REQUIRED')
    return { model: choice.model, effort, quota: input.quota(choice.model) }
  })
  const warnings: string[] = []
  if (participants.length < rails.minParticipants) warnings.push('MIN_PARTICIPANTS')
  if (rails.requireDistinctModels && new Set(participants.map(p => p.model)).size < participants.length)
    warnings.push('DISTINCT_MODELS')
  for (const key of rails.crossFamilyAgainstStepIds) {
    const families = input.upstream[key]?.map(input.family)
    if (!families?.length || families.includes(undefined) || participants.some(p =>
      !input.family(p.model) || families.includes(input.family(p.model)))) warnings.push('CROSS_FAMILY:' + key)
  }
  if (warnings.length && rails.mode === 'block') throw new Error(warnings.join(','))
  return { scenarioId: scenario.id, participants, warnings, quorum: plan.quorum }
}

export type WorkflowColumn = { id: string; name: string }
export function workflowClassifierForColumns(node: Extract<WorkflowNodeV2, { type: 'classify' }>,
  columns: WorkflowColumn[]): WorkflowClassifierConfig {
  if (!('optionsFrom' in node.config)) return node.config
  return WorkflowClassifierConfigSchema.parse({
    kind: 'choice', instructions: node.config.instructions, minimumConfidence: node.config.minimumConfidence,
    options: columns.map(({ id, name }) => ({ id, label: name })), stopOutcomes: [],
  })
}

export const workflowSourceLimit = 24 * 1024
export function measureWorkflowSource(source: unknown) {
  return new TextEncoder().encode(JSON.stringify(source)).length
}
export function projectWorkflowSource(fields: string[], context: Record<string, unknown>) {
  const projected = Object.fromEntries(fields.map(field => {
    const [root, key] = field.split('.')
    const record = context[root!] as Record<string, unknown> | undefined
    if (!record || !Object.hasOwn(record, key!) || record[key!] === undefined) throw new Error('FIELD_UNAVAILABLE:' + field)
    return [field, record[key!]]
  }))
  if (measureWorkflowSource(projected) > workflowSourceLimit) throw new Error('PROJECTION_EXCEEDS_24_KB')
  return projected
}

export type WorkflowEvidenceIdentity = {
  repo: string; workUnit: string; generation: number; headSha: string; provider: string
  checkId: string; policyRevision: string; environment: string; attempt: number
}
export function workflowEvidenceCurrent(a: WorkflowEvidenceIdentity, b: WorkflowEvidenceIdentity) {
  return (['repo', 'workUnit', 'generation', 'headSha', 'provider', 'checkId', 'policyRevision', 'environment',
    'attempt'] as const).every(key => a[key] === b[key])
}
