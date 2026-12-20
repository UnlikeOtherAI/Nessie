import { checkT3Organize, lockT3PhysicalThread, physicalT3OrganizePolicy, readT3AfterChange, resolveT3GroupCreation,
  retiresT3Thread, t3OrganizeViewer, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, createMcpSecretResolver, devT3Connection, devT3OrganizeError, readBackDevT3Organize,
  t3ThreadWorking } from '@nessie/mcp-manage'
import type { DevTicketWriter, Prisma, WorkUnit } from '@prisma/client'
import { DevSessionOrganizeStateSchema, T3ThreadGroupSchema, workflowT3OrganizeArgs, type T3ThreadGroup,
  type T3ThreadOrganize, type T3ThreadOrganizeError, type WorkflowNodeResult, type WorkflowNodeV2 } from '@nessie/schemas'
import { canActorEditProjectBoards, readWorkflowEffect, workflowViewer } from '@nessie/team-admin'
import { z } from 'zod'
import { workflowDeliveryId } from './workflow-delivery.js'
import type { WorkflowT3Input } from './workflow-t3.js'

type Change = NonNullable<ReturnType<typeof workflowT3OrganizeArgs>>
const fail = (outcome: string): WorkflowNodeResult => ({ state: 'failed', outcome })
const unconfirmed = fail('t3_change_unconfirmed')
const unavailable = fail('t3_session_unavailable')
const revoked = fail('AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION')

async function dispatchWriter(input: WorkflowT3Input, node: Extract<WorkflowNodeV2, { type: 'tool' }>,
  unit: WorkUnit, writer: DevTicketWriter, change: Change, known: T3ThreadGroup[], connect: typeof devT3Connection,
): Promise<WorkflowNodeResult> {
  const { db, actor, id, version, ticketId } = input
  const { organizationId, teamId, userId } = workflowViewer(actor)
  const scope = { organizationId, teamId }
  if (!input.encryption || !await canActorEditProjectBoards(db, actor, writer.projectId)) return unavailable
  const extra = change.target === 'superseded' ? [writer.id] : []
  const operation = workflowDeliveryId(id, [...input.path, unit.id, String(unit.generation), input.request, ...extra],
    input.cursor.loops, node.tool)
  const link = await db.devThreadLink.findFirst({ where: { ...scope, id: writer.id, taskId: ticketId,
    projectId: writer.projectId, agentId: writer.agentId, threadId: writer.sessionId } })
  if (!link?.threadId) return unavailable
  const threadId = link.threadId
  const env = await db.devEnvironment.findFirst({ where: { ...scope, id: link.environmentId } })
  const executorId = env?.machineId
  const instanceId = env?.instanceId
  const ownedInstance = (tx: Prisma.TransactionClient, instance: string) => tx.mcpServerInstance.count({
    where: { id: instance, organizationId, installedBy: userId, scopeId: userId, scopeType: 'user',
      lifecycleState: 'active' },
  })
  if (!env || !instanceId || !executorId || !await verifiedDevEnvironmentMachine(db, scope, instanceId, executorId)
    || !await ownedInstance(db, instanceId)) return unavailable
  const { client, credentialDigest } = await connect(
    db, createMcpSecretResolver(db, input.encryption), organizationId, instanceId, null,
  )
  if (credentialDigest !== link.credentialDigest) return unavailable
  try {
    if (!await readWorkflowEffect(db, id, operation)) await client.prepareOrganize(change.input)
  } catch (error) { return fail(devT3OrganizeError(error)) }
  const physical = { environmentId: env.remoteEnvironmentId, registrationId: env.id, executorId, threadId }
  const persist = (result: WorkflowNodeResult) => db.$executeRaw`
    UPDATE workflow_effect_receipts SET outcome = ${JSON.stringify(result)}::jsonb
    WHERE operation_id = ${operation}::uuid AND run_id = ${id}::uuid`
  const dispatched: { value?: { action: T3ThreadOrganize; failure: T3ThreadOrganizeError | null
    result: WorkflowNodeResult } } = {}
  let result: WorkflowNodeResult
  try {
    result = await db.$transaction(async tx => {
      await lockT3PhysicalThread(tx, threadId)
      const replay = await readWorkflowEffect(tx, id, operation)
      const page = replay ? null : await client.read(threadId, { limit: 1 }, 50, 4_000).catch(() => null)
      const [live] = await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM workflow_runs_v2 r JOIN workflow_installations_v2 i ON r.installation_id = i.id
        WHERE r.id = ${id}::uuid AND r.version = ${version} AND r.status = 'running'
          AND r.task_id = ${ticketId}::uuid AND i.revoked_at IS NULL AND r.delegated_actor_id = ${userId}::uuid
          AND (r.event = 'manual' OR (i.grant_id = r.grant_id AND i.responsible_actor_id = r.delegated_actor_id))
        FOR SHARE OF r, i`
      if (!live || !await t3OrganizeViewer(tx, actor) || !await canActorEditProjectBoards(tx, actor, writer.projectId)
        || !await ownedInstance(tx, instanceId)
        || !await verifiedDevEnvironmentMachine(tx, scope, instanceId, executorId)) {
        return revoked
      }
      const all = await physicalT3OrganizePolicy(tx, physical, { lock: true })
      const policy = all.policies.find(candidate => candidate.link.id === link.id)
      if (!policy?.task || policy.writer?.workUnitId !== unit.id || policy.link.credentialDigest !== credentialDigest) {
        return unavailable
      }
      if (replay) return replay
      if (!page || !change.sessionId && policy.retired !== (change.target === 'superseded')) return unavailable
      if (retiresT3Thread(change.input) && all.holds.some(item => item.link.id !== link.id)) return unavailable
      const refusal = checkT3Organize(change.input, policy, t3ThreadWorking(page.thread))
      if (refusal) return fail(refusal.code)
      if (change.sessionId && policy.retired && policy.task.status !== 'done' && retiresT3Thread(change.input)
        && (!('retire' in change.input) || change.input.retire !== true)) return fail('retirement_required')
      const linkedGroups = change.input.action === 'create_group' ? await tx.devThreadLink.findMany({
        where: { ...scope, taskId: ticketId, projectId: writer.projectId }, select: { organizeState: true },
      }) : []
      const action = resolveT3GroupCreation(change.input, [...known, page.thread.group, ...linkedGroups.map(row =>
        DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group)], id)
      // This receipt survives a disconnect or transaction failure after the remote write.
      // The advisory lock covers the projection read and the entire mutation.
      const claimed = await db.$executeRaw`
        INSERT INTO workflow_effect_receipts (operation_id, run_id, outcome)
        VALUES (${operation}::uuid, ${id}::uuid, ${JSON.stringify(unconfirmed)}::jsonb)
        ON CONFLICT (operation_id) DO NOTHING`
      if (!claimed) return await readWorkflowEffect(tx, id, operation) ?? unconfirmed
      if (action.action === 'archive' && page.thread.archived) {
        const outcome: WorkflowNodeResult = { state: 'completed', output: { workUnit: unit.id, session: link.id } }
        dispatched.value = { action, failure: null, result: outcome }
        await persist(outcome)
        return outcome
      }
      const failure = await applyDevT3Organize(client, action, page, policy.link)
      const group = action.action === 'group' ? action.group : undefined
      const outcome: WorkflowNodeResult = failure ? fail(failure === 'unknown' ? 't3_change_unconfirmed' : failure)
        : { state: 'completed', output: { workUnit: unit.id, session: link.id, ...(group ? { group } : {}) } }
      dispatched.value = { action, failure, result: outcome }
      await persist(outcome)
      return outcome
    }, { timeout: 30_000 })
  } catch (error) {
    if (!dispatched.value) throw error
    result = dispatched.value.result
    await persist(result)
  }
  const saved = dispatched.value
  if (saved) await readT3AfterChange(db, threadId, tx =>
    readBackDevT3Organize(tx, client, saved.action, link, saved.failure)).catch(() => undefined)
  return result
}

export async function dispatchWorkflowT3Organize(input: WorkflowT3Input,
  node: Extract<WorkflowNodeV2, { type: 'tool' }>, connect = devT3Connection): Promise<WorkflowNodeResult> {
  const { db, actor, id, ticketId } = input
  const { organizationId, teamId } = workflowViewer(actor)
  const scope = { organizationId, teamId }
  if (!input.encryption) return fail('t3_connection_unavailable')
  if (!await t3OrganizeViewer(db, actor)) return revoked
  const units = await db.workUnit.findMany({ where: { workflowRunId: id }, orderBy: { id: 'asc' } })
  if (!units.length) return fail('work_unit_required')
  const task = await db.task.findFirst({ where: { id: ticketId, organizationId },
    select: { assignmentRevision: true } })
  if (!task) return unavailable
  const outcomes: unknown[] = []
  const known: T3ThreadGroup[] = []
  for (const unit of units) {
    const document = input.documents.get(unit.id) ?? input.document
    const args = Object.fromEntries(await Promise.all(Object.entries(node.args).map(async ([key, value]) =>
      [key, typeof value === 'string' ? await input.render(value, document) : value])))
    const change = workflowT3OrganizeArgs(node.tool, args, Date.now(), true)
    if (!change || change.sessionId && !z.string().uuid().safeParse(change.sessionId).success) {
      return fail('invalid_t3_action')
    }
    if (change.input.action === 'snooze' && Date.parse(change.input.snoozedUntil) <= Date.now()) {
      return fail('snoozed_until_must_be_in_future')
    }
    const current = { generation: unit.generation, assignmentRevision: task.assignmentRevision,
      releasedAt: null, withdrawnAt: null }
    const writers = await db.devTicketWriter.findMany({ where: { ...scope, taskId: ticketId, workUnitId: unit.id,
      source: 't3', ...(change.sessionId ? { id: change.sessionId }
        : change.target === 'superseded' ? { NOT: current } : current) },
    orderBy: [{ generation: 'desc' }, { id: 'asc' }], ...(change.target === 'current' ? { take: 1 } : {}) })
    if (!writers.length && !change.sessionId && change.target === 'current') return unavailable
    for (const writer of writers) {
      if (!change.sessionId && change.target === 'superseded' && !writer.sessionId) continue
      const result = await dispatchWriter(input, node, unit, writer, change, known, connect)
      if (result.state !== 'completed') return result
      const group = z.object({ group: T3ThreadGroupSchema.optional() }).safeParse(result.output).data?.group
      if (group) known.push(group)
      outcomes.push(result.output)
    }
  }
  return outcomes.length || node.args.target === 'superseded' ? { state: 'completed', output: outcomes } : unavailable
}
