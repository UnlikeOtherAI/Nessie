import { isWorkflowT3Tool } from '@nessie/schemas'
import {
  applyWorkflowReturns, evaluateWorkflowGate, reserveWorkflowWave, type WorkflowCursor,
  type WorkflowGraphV2, type WorkflowNodeResult, type WorkflowNodeV2, type WorkflowTriggerV2,
} from '@nessie/schemas'
import { workflowFailure } from './workflow-v2-recovery.js'
import { parseWorkflowBindingTemplate } from './workflow-binding-grammar.js'
import { compileWorkflowJmespath, evaluateWorkflowJmespath, isWorkflowJmespathTruthy } from './workflow-jmespath.js'

/** Only structural identifiers can be rendered into a wider audience. */
export function workflowNotificationAllowed(template: string) {
  if (template.trimStart().startsWith('jmespath:')) return false
  const parsed = parseWorkflowBindingTemplate(template)
  if (parsed.kind === 'literal') return true
  if (parsed.kind === 'invalid') return false
  const tokens = parsed.kind === 'mixed' ? parsed.tokens : [parsed.token]
  return tokens.every(({ reference: r }) => r.kind === 'live' && r.path.length === 1 &&
    (r.scope === 'trigger' && ['issueId', 'kind', 'dedupKey'].includes(r.path[0]!) ||
      r.scope === 'ticket' && r.path[0] === 'id'))
}

export function validateWorkflowExpressions(graph: WorkflowGraphV2) {
  for (const n of graph.nodes) {
    if (n.type === 'notify' && !workflowNotificationAllowed(n.message)) throw new Error('RESTRICTED_SOURCE')
    const plan = 'modelPlan' in n ? n.modelPlan : undefined
    for (const expression of [n.when, n.waitUntil, n.assert, plan?.freshnessKey,
      ...(plan?.scenarios.map(s => s.match) ?? []), ...(n.type === 'gate' ? n.cases.map(c => c.match) : [])]) {
      if (!expression) continue
      const error = compileWorkflowJmespath(expression)
      if (error) throw new Error('INVALID_EXPRESSION:' + n.id + ':' + error)
    }
  }
}

export const workflowPredicate = (document: unknown) => async (expression: string) => {
  const result = await evaluateWorkflowJmespath(expression, document)
  if (!result.ok) throw new Error('INVALID_EXPRESSION:' + result.error)
  return isWorkflowJmespathTruthy(result.value)
}

export type WorkflowAdmission = {
  event: WorkflowTriggerV2['kind']
  delegatedActorId: string
  grantId?: string
}
export function workflowAuthority(admission: WorkflowAdmission, live: {
  userId: string; grantId?: string | null; revokedAt?: Date | null; responsibleActorId?: string | null
}) {
  if (!admission.delegatedActorId || admission.delegatedActorId !== live.userId || live.revokedAt ||
    (admission.event !== 'manual' && (!admission.grantId || admission.grantId !== live.grantId
      || live.responsibleActorId !== live.userId))) throw new Error('AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION')
  return live.userId
}

/** Reopen failed nodes and derived dead paths. Preserve completed effects, guard
 * skips and uncertain receipts, including effects on parallel branches. */
export function retryWorkflowFailures(cursor: WorkflowCursor) {
  for (const [id, result] of Object.entries(cursor.results)) {
    if (result.state === 'failed') {
      const retries = cursor.retries ??= {}
      retries[id] = (retries[id] ?? 0) + 1
      const child = cursor.children?.[id]
      if (child) retryWorkflowFailures(child.cursor)
    }
    if (result.state === 'failed' || result.state === 'skipped' && result.outcome === 'dead_path')
      delete cursor.results[id]
  }
}

export type WorkflowAttempt = {
  graph: WorkflowGraphV2
  cursor: WorkflowCursor
  admission: WorkflowAdmission
  authorize: () => Promise<Parameters<typeof workflowAuthority>[1]>
  hydrate: (unitId?: string) => Promise<Record<string, unknown>>
  unitIds?: () => string[]
  deployments?: () => Promise<ReturnType<typeof import('./workflow-v2-freshness.js').workflowDeployments>>
  persist: (cursor: WorkflowCursor) => Promise<void>
  resolveSubworkflow?: (revisionId: string) => Promise<WorkflowGraphV2>
  scope?: string[]
  revisionId?: string
  visit?: string[]
  perform: (node: WorkflowNodeV2, document: Record<string, unknown>, previous: WorkflowNodeResult | undefined,
    frame: {
      path: string[]; cursor: WorkflowCursor; visit: string[]; documents: Map<string, Record<string, unknown>>
    }) => Promise<WorkflowNodeResult>
}

/** One dispatch drains independent waves. Only a fresh dispatch revisits waits.
 * An ambiguous external receipt is never treated as a retryable failure. */
export async function executeWorkflowAttempt(input: WorkflowAttempt): Promise<'waiting' | 'failed' | 'completed' | 'reconciling'> {
  const { scope = [], visit = [] } = input
  const { cursor, admission, graph } = input
  const check = async () => workflowAuthority(admission, await input.authorize())
  await check()
  const previous = { ...cursor.results }
  for (const [key, result] of Object.entries(cursor.results)) {
    if (result.state === 'waiting') delete cursor.results[key]
    if (result.state === 'running') result.state = 'reconciling'
  }
  for (;;) {
    applyWorkflowReturns(graph, cursor)
    const wave = reserveWorkflowWave(graph, cursor, scope.length ? 'manual' : admission.event)
    await input.persist(cursor)
    if (!wave.length) break
    const snapshots = structuredClone(cursor.results)
    const outcomes = await Promise.allSettled(wave.map(async node => {
      await check()
      const ids = input.unitIds?.() ?? []
      const documents = new Map<string, Record<string, unknown>>()
      const scoped = JSON.stringify(node).includes('current.') || node.type === 't3_session' ||
        node.type === 'tool' && isWorkflowT3Tool(node.tool)
      const staging = node.waitUntil?.includes('current.staging') || node.assert?.includes('current.staging')
      const deployment = staging && input.deployments ? await input.deployments() : undefined
      const stamp = deployment?.stamp
      const deployed = !!deployment?.views.length &&
        deployment.views.every(v => v.headSha && v.staging?.versionSha === v.headSha)
      const targets = scoped && ids.length ? ids : deployment?.views.length ? deployment.views.map(v => v.workUnit) : ['']
      for (const id of targets) {
        const live = await input.hydrate(id || undefined)
        const view = deployment?.views.find(v => v.workUnit === id)
        documents.set(id, { ...live, ...(view ? { current: { ...live.current as object, ...view } } : {}),
          steps: snapshots, run: { ...live.run as object, loops: cursor.loops,
            ...(input.revisionId ? { workflowRevision: input.revisionId } : {}) } })
      }
      const decisions = await Promise.all(
        [...documents.values()].map(doc => evaluateWorkflowGate(node, workflowPredicate(doc)))
      )
      const blocked = decisions.find(r => r?.state === 'failed') ?? decisions.find(r => r?.state === 'waiting')
      if (blocked) return blocked
      const first = decisions[0]
      if (!decisions.every(r => r?.state === first?.state && r?.outcome === first?.outcome))
        return { state: 'waiting' as const, outcome: 'unit_states_differ' }
      if (first) return { ...first, ...(stamp ? { deploymentStamp: stamp } : {}),
        ...(first.state === 'completed' && deployed
          ? { requiredState: 'deployed' as const } : {}) }
      const document = documents.get(targets[0]!)!
      await check()
      const path = [...scope, node.id]
      const nextVisit = [...visit, node.id, String(cursor.retries?.[node.id] ?? 0)]
      if (node.type === 'subworkflow') {
        if (!input.resolveSubworkflow || scope.length >= 4)
          return { state: 'failed' as const, outcome: 'invalid_subworkflow' }
        const children = cursor.children ??= {}
        const child = children[node.id] ??= {
          revisionId: node.revisionId, graph: await input.resolveSubworkflow(node.revisionId),
          cursor: { results: {}, loops: {} },
        }
        if (child.revisionId !== node.revisionId || !child.graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual'))
          return { state: 'failed' as const, outcome: 'invalid_subworkflow' }
        const state = await executeWorkflowAttempt({ ...input, ...child, scope: path,
          visit: [...nextVisit, JSON.stringify(Object.entries(cursor.loops).sort())],
          persist: () => input.persist(cursor) })
        return { state, outcome: 'subworkflow' }
      }
      const performed = await input.perform(node, document, previous[node.id], {
        path, cursor, visit: nextVisit, documents
      })
      return stamp ? { ...performed, deploymentStamp: stamp, deployed } : performed
    }))
    for (const [i, result] of outcomes.entries()) {
      const key = wave[i]!.id
      if (result.status === 'fulfilled') cursor.results[key] = result.value
      else {
        const failure = workflowFailure(result.reason)
        if (failure.recovery === 'reauthorize') {
          delete cursor.results[key]
          cursor.incident = { code: failure.outcome!, recovery: 'reauthorize' }
        } else cursor.results[key] = failure
      }
    }
    await input.persist(cursor)
    const error = outcomes.find(r => r.status === 'rejected' &&
      (workflowFailure(r.reason).state === 'reconciling' || workflowFailure(r.reason).recovery === 'reauthorize'))
    if (error?.status === 'rejected') throw error.reason
  }
  const states = Object.values(cursor.results).map(r => r.state)
  if (states.includes('reconciling')) return 'reconciling'
  if (states.includes('failed')) return 'failed'
  return states.includes('waiting') || states.length !== graph.nodes.length ? 'waiting' : 'completed'
}
