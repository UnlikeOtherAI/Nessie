import { createHash, randomUUID } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { WorkflowTicketPlanSchema, type WorkflowTicketPlan, WorkflowBindingV2Schema,
  matchesWorkflowTrigger, resolveWorkflowBinding, WorkflowGraphV2Schema,
  type AuthorizedActionContext, type WorkflowBindingV2, type WorkflowTriggerV2 } from '@nessie/schemas'
import { workflowViewer, fenceWorkflowData, sanitizeWorkflowData } from './workflow-v2-context.js'
import { findAccessibleTask } from './task-access.js'

/** Logical IDs are reusable across runs. Writer leases always use physical units. */
export function snapshotWorkflowPlan(saved: WorkflowTicketPlan) {
  const ids = new Map(saved.workUnits.map(u => [u.id, randomUUID()]))
  return {
    ...saved,
    unitLayout: saved.unitLayout && Object.fromEntries(
      Object.entries(saved.unitLayout).map(([key, point]) => [ids.get(key)!, point])
    ),
    workUnits: saved.workUnits.map(u => ({ ...u, id: ids.get(u.id)! })),
    dependencies: saved.dependencies.map(d => ({ ...d, from: ids.get(d.from)!, to: ids.get(d.to)! })),
  }
}

export type WorkflowSignal = {
  trigger: Exclude<WorkflowTriggerV2, { kind: 'manual' }>
  deliveryId: string
  occurredAt?: Date
  facts: Omit<WorkflowBindingV2, 'trigger'>
  issueId?: string
  fingerprint?: string
  headSha?: string
  message?: string
  payload?: unknown
}

export function workflowSignalKey(signal: WorkflowSignal, trigger: WorkflowTriggerV2) {
  if (signal.trigger.kind !== 'error_alert' || trigger.kind !== 'error_alert') {
    if (!signal.deliveryId) throw new Error('MISSING_DELIVERY_ID')
    return [signal.trigger.kind, signal.deliveryId]
  }
  const identity = signal.fingerprint || signal.issueId
  if (!identity || !signal.trigger.provider) throw new Error('MISSING_ALERT_IDENTITY')
  return ['error_alert', signal.trigger.provider, identity, trigger.regressionOnNewSha ? signal.headSha ?? null : null]
}

export async function workflowSignalTarget(db: Prisma.TransactionClient, organizationId: string,
  teamId: string, signal: WorkflowSignal, includeInactive = false) {
  const at = signal.occurredAt
  const rows = await db.workflowBinding.findMany({ where: {
    ...(at ? { createdAt: { lt: at } } : {}),
    installation: {
      revision: { definition: { organizationId, teamId } },
      ...(includeInactive ? {} : { revokedAt: null, grantId: { not: null },
        ...(at ? { authorizedAt: { lt: at } } : {}) }),
    },
  }, include: { installation: { include: { revision: true } } } })
  const applicable = rows.filter(row => WorkflowGraphV2Schema.parse(row.installation.revision.graph)
    .nodes.some(n => n.type === 'trigger' && matchesWorkflowTrigger(n.trigger, signal.trigger)))
  return resolveWorkflowBinding(
    applicable.map(row => ({ ...row, selector: WorkflowBindingV2Schema.parse(row.selector) })),
    { ...signal.facts, trigger: signal.trigger })?.installation
}

/** Trusted event ingress only. The caller supplies the verified grant holder's
 * admitted context. Neither graph inputs nor external payloads can set it. */
export async function dispatchWorkflowSignal(prisma: PrismaClient, actor: AuthorizedActionContext,
  grantId: string, signal: WorkflowSignal) {
  return prisma.$transaction(tx => commitWorkflowSignal(tx, actor, grantId, signal))
}

export async function commitWorkflowSignal(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  grantId: string, signal: WorkflowSignal) {
  const { userId, organizationId, teamId, isOrganizationAdmin } = workflowViewer(actor)
  if (!isOrganizationAdmin || !grantId) throw new Error('WORKFLOW_GRANT_REQUIRED')
  const install = await workflowSignalTarget(tx, organizationId, teamId, signal)
  if (!install) return null
  if (install.grantId !== grantId || install.responsibleActorId !== userId) throw new Error('WORKFLOW_GRANT_REQUIRED')
  const [grant] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM workflow_installations_v2 WHERE id = ${install.id}::uuid AND grant_id = ${grantId}::uuid
      AND responsible_actor_id = ${userId}::uuid AND revoked_at IS NULL FOR SHARE`
  if (!grant) throw new Error('WORKFLOW_GRANT_REQUIRED')
  const graph = WorkflowGraphV2Schema.parse(install.revision.graph)
  const triggers = graph.nodes.filter(n => n.type === 'trigger')
  const source = triggers.find(n => matchesWorkflowTrigger(n.trigger, signal.trigger))
  if (!source || source.type !== 'trigger') return null
  const taskId = signal.facts.ticketId
  if (taskId && !await findAccessibleTask(tx, workflowViewer(actor), taskId)) throw new Error('TICKET_UNAVAILABLE')
  const key = workflowSignalKey(signal, source.trigger)
  const dedupKey = createHash('sha256').update(JSON.stringify([install.id, ...key])).digest('hex')
  const issueKey = key[0] === 'error_alert'
    ? createHash('sha256').update(JSON.stringify([install.id, ...key.slice(0, 3)])).digest('hex') : null
  const inserted = await tx.$executeRaw`
    INSERT INTO workflow_signal_receipts (dedup_key, issue_key) VALUES (${dedupKey}, ${issueKey})
    ON CONFLICT DO NOTHING`
  if (!inserted) return null
  const regression = !!issueKey && !!signal.headSha && await tx.workflowSignalReceipt.count({ where: { issueKey } }) > 1
  const trigger = sanitizeWorkflowData({ ...signal.trigger, dedupKey, regression,
    projectId: signal.facts.projectId ?? null, boardId: signal.facts.boardId ?? null,
    repository: signal.facts.repository ?? null,
    issueId: signal.issueId ?? null, fingerprint: signal.fingerprint ?? null, headSha: signal.headSha ?? null,
    message: fenceWorkflowData(signal.message ?? '', 'trigger'), payload: fenceWorkflowData(signal.payload ?? {}, 'trigger'),
  })
  const plan = taskId && await tx.workflowPlan.findFirst({ where: { taskId, teamId } })
  const saved = plan ? WorkflowTicketPlanSchema.parse(plan.plan) : null
  if (saved && saved.revisionId !== install.revisionId) throw new Error('WORKFLOW_REVISION_CONFLICT')
  const snapshot = saved && snapshotWorkflowPlan(saved)
  const entries = snapshot ? snapshot.graph.nodes.filter(n => n.type === 'trigger') : triggers
  if (!entries.some(n => matchesWorkflowTrigger(n.trigger, signal.trigger))) throw new Error('TRIGGER_MISMATCH')
  const run = await tx.workflowRunV2.create({ data: {
    taskId, event: source.trigger.kind, installationId: install.id, revisionId: install.revisionId,
    delegatedActorId: userId, grantId, units: snapshot ? { create: snapshot.workUnits } : undefined,
    cursor: JSON.parse(JSON.stringify({ ...(snapshot ? { plan: snapshot } : {}), results: Object.fromEntries(entries
      .filter(n => !matchesWorkflowTrigger(n.trigger, signal.trigger))
      .map(n => [n.id, { state: 'skipped' }])), loops: {} })),
    triggerData: trigger as Prisma.InputJsonValue,
  } })
  await enqueueQueueJob(tx, { topic: 'workflow.run.execute', idempotencyKey: 'workflow-v2:' + run.id + ':' + run.version,
    payload: { workflowRunId: run.id, graphVersion: 2, dispatchVersion: run.version, actorContext: actor } })
  return run.id
}
