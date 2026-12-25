import { workflowEvidenceCurrent, workflowOrder, type WorkflowEvidenceIdentity,
  type WorkflowCursor, type WorkflowGraphV2 } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

type Evidence = WorkflowEvidenceIdentity & { versionSha?: string; passed?: boolean; state?: string; merged?: boolean }
type Output = { workUnit: string; headSha: string; reviews?: Evidence[]; checks?: Evidence[] }
type Unit = { id: string; generation: number; repository: string; pullRequest: unknown; evidence: unknown }

/** Polls do not change a deployment's identity. A new deployment of the
 * same SHA does, as does withdrawal of the workspace attestation. */
export function workflowDeployments(units: Unit[]) {
  const views = units.map(unit => {
    const headSha = (unit.pullRequest as { headSha?: string } | null)?.headSha
    const staging = ((Array.isArray(unit.evidence) ? unit.evidence : []) as Evidence[]).find(e =>
      e.environment === 'staging' && e.repo === unit.repository && e.generation === unit.generation &&
      e.workUnit === unit.id && e.headSha === headSha && !!e.versionSha)
    return { workUnit: unit.id, repository: unit.repository, generation: unit.generation, headSha,
      staging: staging ? {
        versionSha: staging.versionSha, checkId: staging.checkId, policyRevision: staging.policyRevision
      } : null }
  }).sort((a, b) => a.workUnit.localeCompare(b.workUnit))
  return { views, stamp: JSON.stringify(views) }
}

/** Only compare receipts created by the typed T3/host adapters. No author or
 * agent-supplied JSON can declare a check valid. Preserve unrelated branches. */
export function invalidateWorkflowReceipts(graph: WorkflowGraphV2, cursor: WorkflowCursor, units: Unit[]): boolean {
  const changed = new Set<string>()
  const byKey = new Map(graph.nodes.map(n => [n.id, n]))
  for (const key of workflowOrder([...byKey.keys()], graph.edges)) {
    const step = byKey.get(key)!
    const child = cursor.children?.[key]
    const result = cursor.results[key]
    const changedChild = child && invalidateWorkflowReceipts(child.graph, child.cursor, units)
    const derived = graph.edges.some(e => e.to === key && changed.has(e.from))
    const hasReceipts = step.type === 't3_session' && step.access === 'read_only' ||
      step.type === 'tool' && step.tool === 'dev_thread_publish'
    const affected: Output[] = hasReceipts && result?.state === 'completed' && Array.isArray(result.output)
      ? result.output.filter((out: Output) => {
        const unit = units.find(u => u.id === out.workUnit)
        if (!unit || (unit.pullRequest as { headSha?: string } | null)?.headSha !== out.headSha) return true
        const live = (Array.isArray(unit.evidence) ? unit.evidence : []) as Evidence[]
        const prior = out.checks ?? out.reviews ?? []
        if (out.checks && live.filter(e => e.environment === 'ci').length !== prior.length) return true
        return prior.some(old => old.generation !== unit.generation || old.repo !== unit.repository ||
          !live.some(e => workflowEvidenceCurrent(old, e) && old.state === e.state &&
            old.passed === e.passed && old.merged === e.merged))
      }) : []
    const stale = affected.length > 0
    if (stale) {
      const retries = (cursor.unitRetries ??= {})[key] ??= {}
      for (const unit of affected) retries[unit.workUnit] = (retries[unit.workUnit] ?? 0) + 1
    }
    // A dependency can wait for staging independently of the node's own
    // outcome (for instance a PR that has already merged). Never re-run the
    // producing action simply to learn that a deployment has appeared.
    if (result?.state === 'completed' && graph.edges.some(e => e.from === key && e.requiredState === 'deployed')) {
      const { views, stamp } = workflowDeployments(units)
      if (result.deploymentStamp === undefined && views.length
        && views.every(v => v.headSha && v.staging?.versionSha === v.headSha)) {
        result.deployed = true
        result.deploymentStamp = stamp
      }
    }
    const redeployed = result?.deploymentStamp !== undefined
      && result.deploymentStamp !== workflowDeployments(units).stamp
    if (!(derived || changedChild || stale || redeployed)) continue
    changed.add(key)
    if (!result) continue
    if (result.state === 'running' || result.state === 'reconciling') throw new Error('RECONCILE_ORIGINAL_ATTEMPT')
    if ((derived || redeployed) && result.state === 'completed' && (step.type === 'board_action' || step.type === 'notify' ||
        step.type === 'agent' || step.type === 't3_session' && step.access === 'writer'))
      throw new Error('REVIEW_COMPLETED_EFFECT')
    delete cursor.results[key]
    if (step.type === 'human_approval' || step.type === 'hold') {
      const retries = cursor.retries ??= {}
      retries[key] = (retries[key] ?? 0) + 1
    }
  }
  return changed.size > 0
}

export async function refreshWorkflowReceipts(db: Prisma.TransactionClient, runId: string,
  graph: WorkflowGraphV2, cursor: WorkflowCursor) {
  const units = await db.$queryRaw<Unit[]>`
    SELECT id, generation, repository, pull_request AS "pullRequest", evidence FROM workflow_work_units
    WHERE workflow_run_id = ${runId}::uuid FOR SHARE`
  return invalidateWorkflowReceipts(graph, cursor, units)
}
