import { createHash } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { WorkflowBindingV2Schema, matchesWorkflowTrigger, resolveWorkflowBinding, WorkflowGraphV2Schema,
  type AuthorizedActionContext, type WorkflowBindingV2, type WorkflowTriggerV2 } from '@nessie/schemas'
import { workflowViewer, fenceWorkflowData, sanitizeWorkflowData } from './workflow-v2-context.js'
import { findAccessibleTask } from './task-access.js'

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
  teamId: string, signal: WorkflowSignal) {
  const at = signal.occurredAt
  const rows = await db.workflowBinding.findMany({ where: {
    ...(at ? { createdAt: { lt: at } } : {}),
    installation: {
      revision: { definition: { organizationId, teamId } }, revokedAt: null, grantId: { not: null },
      ...(at ? { authorizedAt: { lt: at } } : {}),
    },
  }, include: { installation: { include: { revision: true } } } })
  const applicable = rows.filter(row => WorkflowGraphV2Schema.parse(row.installation.revision.graph)
    .nodes.some(n => n.type === 'trigger' && matchesWorkflowTrigger(n.trigger, signal.trigger)))
  return resolveWorkflowBinding(applicable.map(row => ({ ...row, selector: WorkflowBindingV2Schema.parse(row.selector) })),
    { ...signal.facts, trigger: signal.trigger })?.installation
}

/** Trusted event ingress only. The caller supplies the verified grant holder's
 * admitted context. Neither graph inputs nor external payloads can set it. */
export async function dispatchWorkflowSignal(prisma: PrismaClient, actor: AuthorizedActionContext,
  grantId: string, signal: WorkflowSignal) {
  const { userId, organizationId, teamId, isOrganizationAdmin } = workflowViewer(actor)
  if (!isOrganizationAdmin || !grantId) throw new Error('WORKFLOW_GRANT_REQUIRED')
  return prisma.$transaction(async tx => {
    const install = await workflowSignalTarget(tx, organizationId, teamId, signal)
    if (!install) return null
    if (install.grantId !== grantId || install.responsibleActorId !== userId) throw new Error('WORKFLOW_GRANT_REQUIRED')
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
      issueId: signal.issueId ?? null, fingerprint: signal.fingerprint ?? null, headSha: signal.headSha ?? null,
      message: fenceWorkflowData(signal.message ?? '', 'trigger'), payload: fenceWorkflowData(signal.payload ?? {}, 'trigger'),
    })
    const run = await tx.workflowRunV2.create({ data: {
      taskId, event: source.trigger.kind, installationId: install.id, revisionId: install.revisionId,
      delegatedActorId: userId, grantId, cursor: { results: Object.fromEntries(triggers
        .filter(n => !matchesWorkflowTrigger(n.trigger, signal.trigger))
        .map(n => [n.id, { state: 'skipped' }])), loops: {} },
      triggerData: trigger as Prisma.InputJsonValue,
    } })
    await enqueueQueueJob(tx, { topic: 'workflow.run.execute', idempotencyKey: 'workflow-v2:' + run.id + ':' + run.version,
      payload: { workflowRunId: run.id, graphVersion: 2, dispatchVersion: run.version, actorContext: actor } })
    return run.id
  })
}
