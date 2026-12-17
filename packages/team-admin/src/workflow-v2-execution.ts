import {
  applyWorkflowReturns, evaluateWorkflowGate, reserveWorkflowWave, type WorkflowCursor,
  type WorkflowGraphV2, type WorkflowNodeResult, type WorkflowNodeV2, type WorkflowTriggerV2,
} from '@nessie/schemas'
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
    if (result.state === 'failed' || result.state === 'skipped' && result.outcome === 'dead_path')
      delete cursor.results[id]
  }
}

export type WorkflowAttempt = {
  graph: WorkflowGraphV2
  cursor: WorkflowCursor
  admission: WorkflowAdmission
  authorize: () => Promise<Parameters<typeof workflowAuthority>[1]>
  hydrate: () => Promise<Record<string, unknown>>
  persist: (cursor: WorkflowCursor) => Promise<void>
  perform: (node: WorkflowNodeV2, document: Record<string, unknown>) => Promise<WorkflowNodeResult>
}

/** One dispatch drains independent waves. Only a fresh dispatch revisits waits.
 * An ambiguous external receipt is never treated as a retryable failure. */
export async function executeWorkflowAttempt(input: WorkflowAttempt) {
  const { cursor, admission, graph } = input
  const check = async () => workflowAuthority(admission, await input.authorize())
  await check()
  for (const [key, result] of Object.entries(cursor.results)) {
    if (result.state === 'waiting') delete cursor.results[key]
    if (result.state === 'running') result.state = 'reconciling'
  }
  for (;;) {
    applyWorkflowReturns(graph, cursor)
    const wave = reserveWorkflowWave(graph, cursor, admission.event)
    await input.persist(cursor)
    if (!wave.length) break
    const snapshots = structuredClone(cursor.results)
    const dispatched = new Set<string>()
    const outcomes = await Promise.allSettled(wave.map(async node => {
      await check()
      const document = { ...await input.hydrate(), steps: snapshots }
      const result = await evaluateWorkflowGate(node, workflowPredicate(document))
      if (result) return result
      await check()
      dispatched.add(node.id)
      return input.perform(node, document)
    }))
    for (const [i, result] of outcomes.entries()) {
      const key = wave[i]!.id
      if (result.status === 'fulfilled') cursor.results[key] = result.value
      else if (dispatched.has(key)) cursor.results[key] = { state: 'reconciling', outcome: 'verify_original_attempt' }
      else delete cursor.results[key] // No external operation began. Recheck admission on resume.
    }
    await input.persist(cursor)
    const error = outcomes.find(r => r.status === 'rejected')
    if (error?.status === 'rejected') throw error.reason
  }
  const states = Object.values(cursor.results).map(r => r.state)
  if (states.includes('reconciling')) return 'reconciling'
  if (states.includes('failed')) return 'failed'
  return states.includes('waiting') || states.length !== graph.nodes.length ? 'waiting' : 'completed'
}
