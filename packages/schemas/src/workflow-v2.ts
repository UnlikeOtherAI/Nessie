import { z } from 'zod'
import { listWorkflowClassifierOutcomes, WorkflowClassifierConfigSchema } from './workflow-classifier.js'
import { hasWorkflowT3OrganizeArgs, isWorkflowT3Organize, workflowT3OrganizeArgs } from './workflow-t3-organize.js'
export { workflowT3OrganizeArgs } from './workflow-t3-organize.js'

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/)
  .refine(value => value !== 'prototype' && !Object.hasOwn(Object.prototype, value))
const name = z.string().min(1).max(160)
const expression = z.string().trim().min(1).max(2048)
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
const unique = (ids: string[]) => new Set(ids).size === ids.length
const model = z.object({
  model: name, effort: z.enum(['inherit', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
}).strict()
export const ScenarioModelPlanSchema = z.object({
  scenarios: z.array(z.object({
    id, name, match: expression.optional(), isDefault: z.boolean().optional(),
    participants: z.array(model.extend({ fallbacks: z.array(model).max(12) }).strict()).min(1).max(16),
  }).strict()).min(1).max(32),
  freshnessKey: expression,
  quorum: z.number().int().positive(),
  guardRails: z.object({
    minParticipants: z.number().int().positive(), requireDistinctModels: z.boolean(),
    crossFamilyAgainstStepIds: z.array(id), mode: z.enum(['warn', 'block']),
  }).strict(),
}).strict().superRefine(({ scenarios, quorum, guardRails }, ctx) => {
  if (!unique(scenarios.map(s => s.id))) ctx.addIssue({ code: 'custom', message: 'Duplicate scenario' })
  scenarios.forEach((s, i) => {
    const last = i === scenarios.length - 1
    if (!!s.isDefault !== last || !!s.match === last)
      ctx.addIssue({ code: 'custom', path: ['scenarios', i], message: 'Only the final scenario is the unconditional default' })
    const distinct = new Set(s.participants.map(p => p.model)).size
    if (quorum > s.participants.length || (guardRails.mode === 'block' &&
      (s.participants.length < guardRails.minParticipants ||
        guardRails.requireDistinctModels && distinct !== s.participants.length)))
      ctx.addIssue({ code: 'custom', path: ['scenarios', i], message: 'Participants cannot meet policy' })
  })
})
export type ScenarioModelPlan = z.infer<typeof ScenarioModelPlanSchema>

export const workflowContextFields = {
  ticket: ['id', 'title', 'priority', 'detail', 'comments', 'board', 'column', 'columns', 'type', 'epic',
    'labels', 'checklist', 'evals', 'attachments', 'documents', 'dependencies', 'workUnits', 'sessions',
    'pullRequests', 'revision', 'observedAt'],
  current: ['workUnit', 'session', 'repository', 'branch', 'pullRequest', 'headSha', 'staging'],
  trigger: ['kind', 'provider', 'projectId', 'boardId', 'repository', 'action', 'agentId', 'userId', 'role', 'columnId', 'cron', 'issueId', 'fingerprint', 'dedupKey', 'headSha', 'regression', 'message', 'payload'],
  run: ['id', 'workflowRevision', 'loops'],
} as const
export const workflowProjectionFields = Object.entries(workflowContextFields)
  .flatMap(([root, keys]) => keys.map(key => root + '.' + key))
const projection = z.array(z.string().refine(key => workflowProjectionFields.includes(key))).min(1).refine(unique)
export const workflowTriggerKinds = ['manual', 'ticket_assigned', 'ticket_created', 'board_column_entered',
  'pr_event', 'error_alert', 'schedule'] as const
export const WorkflowTriggerV2Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }).strict(),
  z.object({ kind: z.literal('ticket_assigned'), agentId: id.optional(), userId: id.optional(), role: name.optional() }).strict(),
  z.object({ kind: z.literal('ticket_created') }).strict(),
  z.object({ kind: z.literal('board_column_entered'), columnId: id }).strict(),
  z.object({ kind: z.literal('pr_event'), action: z.enum(['opened', 'synchronized', 'checks_completed', 'review_requested']) }).strict(),
  z.object({ kind: z.literal('error_alert'), provider: name.optional(), regressionOnNewSha: z.boolean() }).strict(),
  z.object({ kind: z.literal('schedule'), cron: name }).strict(),
])
export type WorkflowTriggerV2 = z.infer<typeof WorkflowTriggerV2Schema>
const base = z.object({
  id, title: name, when: expression.optional(), waitUntil: expression.optional(), assert: expression.optional(),
  joinMode: z.enum(['all_active', 'all', 'any', 'quorum', 'settled']).optional(),
  quorum: z.number().int().positive().optional(),
}).strict()
const workflowT3Tools: ReadonlySet<string> = new Set(['dev_thread_publish', 'dev_thread_organize', 'dev_thread_group'])
export const isWorkflowT3Tool = (tool: string) => workflowT3Tools.has(tool)
export const WorkflowToolV2Schema = name.refine(tool => ['web_search', 'web_fetch'].includes(tool) || isWorkflowT3Tool(tool),
  'Unsupported workflow tool')

const role = { prompt: z.string().max(16000), modelPlan: ScenarioModelPlanSchema.optional() }
export const WorkflowNodeV2Schema = z.discriminatedUnion('type', [
  base.extend({ type: z.literal('trigger'), trigger: WorkflowTriggerV2Schema }),
  base.extend({ type: z.literal('gate'), cases: z.array(z.object({ match: expression, outcome: id }).strict()).max(32), defaultOutcome: id }),
  base.extend({ type: z.literal('classify'), source: projection, config: z.union([
    z.object({ kind: z.literal('choice'), optionsFrom: z.literal('board.columns'), instructions: z.string().min(1).max(4000),
      minimumConfidence: z.number().int().min(1).max(100) }).strict(),
    WorkflowClassifierConfigSchema.refine(config => config.source === undefined, 'Set source on the node'),
  ]) }),
  base.extend({ type: z.literal('agent'), ...role, agentId: id.optional() }),
  base.extend({ type: z.literal('t3_session'), ...role, access: z.enum(['writer', 'read_only']) }),
  base.extend({ type: z.literal('tool'), tool: WorkflowToolV2Schema, args: z.record(z.unknown()) }),
  base.extend({ type: z.literal('human_approval'), question: name }),
  base.extend({ type: z.literal('board_action'), action: z.enum(['move_to_column', 'create_ticket']),
    overruleUncheckedEvals: z.boolean().optional(), overruleReason: z.string().max(4000).optional(),
    fromStepId: id.optional(), assigneeAgentId: z.string().uuid().optional(), boardId: id.optional(),
    titleTemplate: name.optional(), detail: z.string().max(16000).optional() }),
  base.extend({ type: z.literal('notify'), message: z.string().min(1).max(8000), destination: z.literal('project_chat_or_owner_dm') }),
  base.extend({ type: z.literal('hold'), reason: name }),
  base.extend({ type: z.literal('subworkflow'), revisionId: z.string().uuid() }),
])
export const WorkflowEdgeV2Schema = z.object({
  id, from: id, to: id, outcome: id.optional(), requiredState: z.enum(['completed', 'approved', 'merged', 'deployed']).optional(),
}).strict()
export const WorkflowLoopSchema = z.object({
  loopId: id, entryNodeId: id, maxIterations: z.number().int().min(1).max(10),
  returnFromNodeId: id, outcome: id, exhaustedGateNodeId: id,
  invalidateNodesOnReturn: z.array(id).max(256).refine(unique),
}).strict()
export const WorkflowMonitorSchema = z.object({
  type: z.literal('monitor_progress'),
  tailMessages: z.number().int().min(3).max(5).default(4),
  maxCharsPerMessage: z.number().int().min(50).max(1000).default(320),
  afterPosition: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  id, title: name, watches: z.array(id).min(1).refine(unique), intervalSeconds: z.number().int().min(60).max(86400),
}).strict()
export const WorkflowBindingV2Schema = z.object({
  ticketId: z.string().uuid().optional(), projectId: z.string().uuid().optional(),
  boardId: z.string().uuid().optional(), ticketType: name.optional(), repository: name.optional(),
  labels: z.array(name).max(50).optional(), trigger: WorkflowTriggerV2Schema.optional(),
}).strict().refine(s => !s.ticketType || !!s.boardId, 'Ticket type needs a board')
export type WorkflowBindingV2 = z.infer<typeof WorkflowBindingV2Schema>
export type WorkflowNodeV2 = z.infer<typeof WorkflowNodeV2Schema>
export type WorkflowEdgeV2 = z.infer<typeof WorkflowEdgeV2Schema>

export function workflowOrder(ids: string[], edges: { from: string; to: string }[]) {
  const incoming = new Map(ids.map(key => [key, 0]))
  const children = new Map<string, string[]>()
  for (const { from, to } of edges) {
    if (!incoming.has(from) || !incoming.has(to)) throw new Error('Unknown endpoint')
    incoming.set(to, incoming.get(to)! + 1)
    const list = children.get(from) ?? []
    list.push(to)
    children.set(from, list)
  }
  const order = ids.filter(key => !incoming.get(key))
  for (const key of order) for (const child of children.get(key) ?? []) {
    incoming.set(child, incoming.get(child)! - 1)
    if (!incoming.get(child)) order.push(child)
  }
  if (!unique(ids) || order.length !== ids.length) throw new Error('Duplicate node or unbounded cycle')
  return order
}

export const WorkflowGraphV2Schema = z.object({
  schemaVersion: z.literal(2), nodes: z.array(WorkflowNodeV2Schema).min(1).max(256),
  edges: z.array(WorkflowEdgeV2Schema).max(1024), loops: z.array(WorkflowLoopSchema).max(32),
  monitors: z.array(WorkflowMonitorSchema).max(32), layout: z.record(id, position).optional(),
}).strict().superRefine(({ nodes, edges, loops, monitors, layout }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message })
  const ids = nodes.map(node => node.id)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const keys = [...ids, ...monitors.map(m => m.id)]
  if (!unique(keys) || !unique(edges.map(e => e.id)) || !unique(loops.map(l => l.loopId))
    || !unique(edges.map(e => JSON.stringify([e.from, e.outcome, e.to])))) fail('Duplicate identifier or connection')
  if (Object.keys(layout ?? {}).some(key => !keys.includes(key))) fail('Unknown layout entry')
  if (monitors.some(m => m.watches.some(key => !byId.has(key)))) fail('Unknown observation target')
  let order: string[]
  try { order = workflowOrder(ids, edges) } catch { fail('Unknown endpoint or cycle. Use a bounded loop.'); return }
  const ancestors = new Map<string, Set<string>>()
  for (const key of order) {
    const node = byId.get(key)!
    const incoming = edges.filter(e => e.to === key)
    const previous = new Set(incoming.flatMap(e => [e.from, ...ancestors.get(e.from)!]))
    ancestors.set(key, previous)
    if ((node.type === 'trigger') !== !incoming.length) fail('Only triggers can start a path')
    if (node.joinMode === 'quorum' && (!node.quorum || node.quorum > incoming.length)) fail('Invalid join quorum')
    if ('modelPlan' in node && node.modelPlan?.guardRails.crossFamilyAgainstStepIds.some(ref =>
      !previous.has(ref) || !['agent', 't3_session'].includes(byId.get(ref)!.type))) fail('Unknown upstream model')
    if (node.type === 'board_action' && node.action === 'create_ticket' && !node.titleTemplate) fail('Ticket title required')
    if (node.type === 'board_action' && node.action === 'move_to_column') {
      if (node.overruleUncheckedEvals && !node.overruleReason?.trim()) fail('An override requires a reason')
      if (!node.fromStepId) { fail('Move requires a source'); continue }
      const source = byId.get(node.fromStepId)
      if (!previous.has(node.fromStepId) || source?.type !== 'classify' || !('optionsFrom' in source.config))
        fail('Move requires a previous board column choice')
    }
    const outcomes = node.type === 'gate' ? [...node.cases.map(c => c.outcome), node.defaultOutcome]
      : node.type === 'classify'
        ? 'optionsFrom' in node.config ? ['unsure', 'selected'] : listWorkflowClassifierOutcomes(node.config).filter(o => !o.stops).map(o => o.id)
        : node.type === 'human_approval' ? ['approved', 'changes'] : []
    for (const e of edges.filter(e => e.from === key)) if (e.outcome && !outcomes.includes(e.outcome)) fail('Unknown or stopped outcome')
    for (const loop of loops.filter(l => l.returnFromNodeId === key)) {
      if (!outcomes.includes(loop.outcome) || !previous.has(loop.entryNodeId)
        || byId.get(loop.entryNodeId)?.type === 'trigger'
        || !['gate', 'hold', 'human_approval'].includes(byId.get(loop.exhaustedGateNodeId)?.type ?? '')
        || !edges.some(e => e.from === key && e.to === loop.exhaustedGateNodeId && e.outcome === loop.outcome)
        || loop.invalidateNodesOnReturn.some(ref => !byId.has(ref) || byId.get(ref)?.type === 'trigger'))
        fail('Loop must return to an ancestor and have an explicit exhaustion path')
    }
  }
  if (!unique(loops.map(l => l.returnFromNodeId + ':' + l.outcome))) fail('Ambiguous loop return')
}).describe('Executable team workflow. Connections form a DAG. Only bounded loops can return to an earlier step.')
export type WorkflowGraphV2 = z.infer<typeof WorkflowGraphV2Schema>
export const WorkflowGraphV2SaveSchema = WorkflowGraphV2Schema.superRefine(({ nodes }, ctx) => {
  nodes.forEach((node, index) => {
    if (node.type === 'tool' && (isWorkflowT3Organize(node.tool)
      ? !workflowT3OrganizeArgs(node.tool, node.args, 0) : hasWorkflowT3OrganizeArgs(node.args))) {
      ctx.addIssue({ code: 'custom', path: ['nodes', index, 'args'], message: 'Invalid session action arguments' })
    }
  })
})

/** A short local branch, never a refspec, option, HEAD, or remote-tracking ref. */
export function isWorkflowBranch(branch: string) {
  return branch !== 'HEAD' && !branch.startsWith('refs/') && !branch.includes('..') &&
    branch.split('/').every(segment => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(segment) &&
      !segment.endsWith('.') && !segment.endsWith('.lock'))
}

export const WorkflowTicketPlanSchema = z.object({
  ticketId: z.string().uuid(), revisionId: z.string().uuid(), graph: WorkflowGraphV2Schema,
  unitLayout: z.record(z.string().uuid(), position).optional(),
  workUnits: z.array(z.object({
    id: z.string().uuid(),
    repository: name.refine(s => !!s.trim() && s === s.trim().toLowerCase()),
    branch: name.refine(isWorkflowBranch),
    workspace: name,
  }).strict()).max(64),
  dependencies: z.array(z.object({ from: z.string().uuid(), to: z.string().uuid(),
    requiredState: z.enum(['completed', 'merged', 'deployed', 'approved']) }).strict()).max(512),
}).strict().superRefine(({ workUnits, dependencies, unitLayout }, ctx) => {
  if (Object.keys(unitLayout ?? {}).some(key => !workUnits.some(u => u.id === key)))
    ctx.addIssue({ code: 'custom', message: 'Unknown work unit position' })
  if (!unique(dependencies.map(d => d.from + '/' + d.to)))
    ctx.addIssue({ code: 'custom', message: 'Duplicate work unit dependency' })
  if (!unique(workUnits.map(u => JSON.stringify([u.repository, u.branch]))))
    ctx.addIssue({ code: 'custom', message: 'Two work units target the same branch' })
  try { workflowOrder(workUnits.map(u => u.id), dependencies) }
  catch { ctx.addIssue({ code: 'custom', message: 'Invalid work unit dependency graph' }) }
})
export type WorkflowTicketPlan = z.infer<typeof WorkflowTicketPlanSchema>
