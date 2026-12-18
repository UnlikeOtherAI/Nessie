import { checkT3Organize, physicalT3OrganizePolicy, resolveT3GroupCreation, retiresT3Thread, t3OrganizeViewer,
  verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, createMcpSecretResolver, devT3Connection, devT3OrganizeError, readBackDevT3Organize,
  t3ThreadWorking } from '@nessie/mcp-manage'
import type { Prisma } from '@prisma/client'
import { T3ThreadGroupSchema, workflowT3OrganizeArgs, type T3ThreadGroup, type WorkflowNodeResult, type WorkflowNodeV2 }
  from '@nessie/schemas'
import { canActorEditProjectBoards, readWorkflowEffect, saveWorkflowEffect, workflowViewer } from '@nessie/team-admin'
import { z } from 'zod'
import { workflowDeliveryId } from './workflow-delivery.js'
import type { WorkflowT3Input } from './workflow-t3.js'

const fail = (outcome: string): WorkflowNodeResult => ({ state: 'failed', outcome })

export async function dispatchWorkflowT3Organize(input: WorkflowT3Input,
  node: Extract<WorkflowNodeV2, { type: 'tool' }>, connect = devT3Connection): Promise<WorkflowNodeResult> {
  const { db, actor, id, version, ticketId } = input
  const viewer = workflowViewer(actor)
  const { organizationId, teamId, userId } = viewer
  const scope = { organizationId, teamId }
  if (!input.encryption) return fail('t3_connection_unavailable')
  if (!await t3OrganizeViewer(db, actor)) return fail('AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION')
  const resolver = createMcpSecretResolver(db, input.encryption)
  const units = await db.workUnit.findMany({ where: { workflowRunId: id }, orderBy: { id: 'asc' } })
  if (!units.length) return fail('work_unit_required')
  const ownedInstance = (tx: Prisma.TransactionClient, instanceId: string) => tx.mcpServerInstance.count({
    where: { id: instanceId, organizationId, installedBy: userId, scopeId: userId, scopeType: 'user',
      lifecycleState: 'active' },
  })
  const outcomes: WorkflowNodeResult[] = []
  const known: T3ThreadGroup[] = []
  for (const unit of units) {
    const document = input.documents.get(unit.id) ?? input.document
    const args = Object.fromEntries(await Promise.all(Object.entries(node.args).map(async ([key, value]) =>
      [key, typeof value === 'string' ? await input.render(value, document) : value])))
    const change = workflowT3OrganizeArgs(node.tool, args)
    if (!change || change.sessionId && !z.string().uuid().safeParse(change.sessionId).success)
      return fail('invalid_t3_action')
    if (change.input.action === 'snooze' && Date.parse(change.input.snoozedUntil) <= Date.now())
      return fail('snoozed_until_must_be_in_future')
    const writer = await db.devTicketWriter.findFirst({ where: { ...scope, taskId: ticketId, workUnitId: unit.id,
      source: 't3', ...(change.sessionId ? { id: change.sessionId }
        : { generation: unit.generation, releasedAt: null, withdrawnAt: null }) } })
    if (!writer && change.sessionId) continue
    if (!writer || !await canActorEditProjectBoards(db, actor, writer.projectId)) return fail('t3_session_unavailable')
    const operation = workflowDeliveryId(id, [...input.path, unit.id, String(unit.generation), input.request],
      input.cursor.loops, node.tool)
    const prior = await readWorkflowEffect(db, id, operation)
    const link = await db.devThreadLink.findFirst({ where: { ...scope, id: writer.id, taskId: ticketId,
      projectId: writer.projectId, agentId: writer.agentId, threadId: writer.sessionId } })
    if (!link?.threadId) return fail('t3_session_unavailable')
    const env = await db.devEnvironment.findFirst({ where: { ...scope, id: link.environmentId } })
    const executorId = env?.machineId
    const instanceId = env?.instanceId
    if (!env || !instanceId || !executorId || !await verifiedDevEnvironmentMachine(db, scope, instanceId, executorId)
      || !await ownedInstance(db, instanceId)) return fail('t3_session_unavailable')
    const { client, credentialDigest } = await connect(db, resolver, organizationId, instanceId, null)
    if (credentialDigest !== link.credentialDigest) return fail('t3_session_unavailable')
    const page = prior ? null : await client.read(link.threadId, { limit: 1 }, 50).catch(() => null)
    if (!page && !prior) return fail('t3_session_unavailable')
    const action = resolveT3GroupCreation(change.input, scope, [...known, page?.thread.group])
    if (!prior) {
      try { await client.prepareOrganize(action) }
      catch (error) { return fail(devT3OrganizeError(error)) }
    }
    const physical = { environmentId: env.remoteEnvironmentId, registrationId: env.id,
      executorId, threadId: link.threadId }
    const guarded = await db.$transaction(async tx => {
      const [live] = await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM workflow_runs_v2 r JOIN workflow_installations_v2 i ON r.installation_id = i.id
        WHERE r.id = ${id}::uuid AND r.version = ${version} AND r.status = 'running'
          AND r.task_id = ${ticketId}::uuid AND i.revoked_at IS NULL AND r.delegated_actor_id = ${userId}::uuid
          AND (r.event = 'manual' OR (i.grant_id = r.grant_id AND i.responsible_actor_id = r.delegated_actor_id))
        FOR SHARE OF r, i`
      if (!live || !await t3OrganizeViewer(tx, actor) || !await canActorEditProjectBoards(tx, actor, writer.projectId)
        || !await ownedInstance(tx, instanceId)
        || !await verifiedDevEnvironmentMachine(tx, scope, instanceId, executorId)) {
        return { result: fail('AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION') }
      }
      const all = await physicalT3OrganizePolicy(tx, physical, { lock: true })
      const policy = all.policies.find(candidate => candidate.link.id === link.id)
      if (!policy?.task || policy.writer?.workUnitId !== unit.id || policy.link.credentialDigest !== credentialDigest)
        return { result: fail('t3_session_unavailable') }
      const replay = await readWorkflowEffect(tx, id, operation)
      if (replay) return { result: replay }
      if (!page) return { result: fail('t3_session_unavailable') }
      if (retiresT3Thread(action) && all.holds.some(item => item.link.id !== link.id))
        return { result: fail('t3_session_unavailable') }
      const refusal = checkT3Organize(action, policy, t3ThreadWorking(page.thread))
      if (refusal) return { result: fail(refusal.code) }
      if (policy.retired && policy.task.status !== 'done' && retiresT3Thread(action)
        && (!('retire' in action) || action.retire !== true)) return { result: fail('retirement_required') }
      const failure = await applyDevT3Organize(client, action, page, policy.link)
      const group = action.action === 'group' ? action.group : undefined
      const result: WorkflowNodeResult = failure ? fail(failure === 'unknown' ? 't3_change_unconfirmed' : failure)
        : { state: 'completed', output: { workUnit: unit.id, session: link.id, ...(group ? { group } : {}) } }
      await saveWorkflowEffect(tx, id, version, operation, result)
      return { result, failure, dispatched: true }
    }, { timeout: 18_000 })
    if (guarded.dispatched) await readBackDevT3Organize(db, client, action, link, guarded.failure ?? null)
    if (guarded.result.state !== 'completed') return guarded.result
    const state = z.object({ group: T3ThreadGroupSchema.optional() }).safeParse(guarded.result.output)
    if (state.data?.group) known.push(state.data.group)
    outcomes.push(guarded.result)
  }
  return outcomes.length ? { state: 'completed', output: outcomes.map(result => result.output) }
    : fail('t3_session_unavailable')
}
