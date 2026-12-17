import { checkT3Organize, retiresT3Thread, t3TicketOrganizePolicy, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { changeDevT3Thread, createMcpSecretResolver, DevT3Error, devT3Connection, t3ThreadWorking } from '@nessie/mcp-manage'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { isT3GroupAction, T3ThreadOrganizeSchema, type WorkflowNodeResult, type WorkflowNodeV2 } from '@nessie/schemas'
import { canModifyProject, readWorkflowEffect, saveWorkflowEffect, workflowViewer } from '@nessie/team-admin'
import { z } from 'zod'
import { workflowDeliveryId } from './workflow-delivery.js'
import type { WorkflowT3Input } from './workflow-t3.js'

const fail = (outcome: string): WorkflowNodeResult => ({ state: 'failed', outcome })
const unknown: WorkflowNodeResult = { state: 'reconciling', outcome: 'VERIFY_ORIGINAL_ATTEMPT', recovery: 'verify_original_attempt' }
const reference = z.object({ sessionId: z.string().uuid().optional() }).passthrough()

export async function dispatchWorkflowT3Organize(input: WorkflowT3Input, node: Extract<WorkflowNodeV2, { type: 'tool' }>)
  : Promise<WorkflowNodeResult> {
  const { db, actor, id, version, ticketId } = input
  const viewer = workflowViewer(actor)
  const { organizationId, teamId, userId } = viewer
  const scope = { organizationId, teamId }
  if (!input.encryption) return fail('t3_connection_unavailable')
  const resolver = createMcpSecretResolver(db, input.encryption)
  const units = await db.workUnit.findMany({ where: { workflowRunId: id } })
  if (!units.length) return fail('work_unit_required')
  const outcomes: WorkflowNodeResult[] = []
  for (const unit of units) {
    const document = input.documents.get(unit.id) ?? input.document
    const raw = Object.fromEntries(await Promise.all(Object.entries(node.args).map(async ([key, value]) =>
      [key, typeof value === 'string' ? await input.render(value, document) : value])))
    const parsed = reference.safeParse(raw)
    if (!parsed.success) return fail('invalid_t3_session')
    const { sessionId, ...args } = parsed.data
    const change = T3ThreadOrganizeSchema.safeParse(args)
    if (!change.success || isT3GroupAction(change.data.action) !== (node.tool === 'dev_thread_group'))
      return fail('invalid_t3_action')
    const operation = workflowDeliveryId(id, [...input.path, unit.id, String(unit.generation), input.request],
      input.cursor.loops, node.tool)
    const prior = await readWorkflowEffect(db, id, operation)
    if (prior) { outcomes.push(prior); continue }
    const writer = await db.devTicketWriter.findFirst({ where: { ...scope, taskId: ticketId, workUnitId: unit.id,
      source: 't3', ...(sessionId ? { id: sessionId } : { generation: unit.generation, releasedAt: null, withdrawnAt: null }) } })
    if (!writer || !await canModifyProject(db, viewer, writer.projectId)) return fail('t3_session_unavailable')
    const link = await db.devThreadLink.findFirst({ where: { ...scope, id: writer.id, taskId: ticketId,
      projectId: writer.projectId, agentId: writer.agentId, threadId: writer.sessionId } })
    if (!link?.threadId) return fail('t3_session_unavailable')
    const env = await db.devEnvironment.findFirst({ where: { ...scope, id: link.environmentId } })
    if (!env?.instanceId || !env.machineId
      || !await verifiedDevEnvironmentMachine(db, scope, env.instanceId, env.machineId))
      return fail('t3_session_unavailable')
    const owner = await db.mcpServerInstance.count({ where: { id: env.instanceId, organizationId,
      installedBy: userId, scopeId: userId, scopeType: 'user', lifecycleState: 'active' } })
    if (!owner) return fail('t3_session_unavailable')
    const { client, credentialDigest } = await devT3Connection(db, resolver, organizationId, env.instanceId, null)
    if (credentialDigest !== link.credentialDigest) return fail('t3_session_unavailable')
    const page = await client.read(link.threadId, { limit: 1 }, 50).catch(error => {
      if (error instanceof DevT3Error) return null
      throw error
    })
    if (!page) return fail('t3_session_unavailable')
    const action = change.data.action === 'create_group'
      ? { action: 'group' as const, group: { id: operation, name: change.data.name } } : change.data
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${ticketId}::uuid FOR SHARE`
      await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${writer.id}::uuid FOR SHARE`
      const [live] = await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM workflow_runs_v2 r JOIN workflow_installations_v2 i ON r.installation_id = i.id
        WHERE r.id = ${id}::uuid AND r.version = ${version} AND r.status = 'running'
          AND r.task_id = ${ticketId}::uuid AND i.revoked_at IS NULL AND r.delegated_actor_id = ${userId}::uuid
          AND (r.event = 'manual' OR (i.grant_id = r.grant_id AND i.responsible_actor_id = r.delegated_actor_id))
        FOR SHARE OF r, i`
      if (!live || (await consumeActorHumanAuthority(tx, actor)).status !== 'allowed'
        || !await verifiedDevEnvironmentMachine(tx, scope, env.instanceId!, env.machineId!))
        return fail('AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION')
      const policy = await t3TicketOrganizePolicy(tx, link)
      if (!policy.task || policy.writer?.workUnitId !== unit.id) return fail('t3_session_unavailable')
      const refusal = checkT3Organize(action, policy, t3ThreadWorking(page.thread))
      if (refusal) return fail(refusal.code)
      if (policy.retired && policy.task.status !== 'done' && retiresT3Thread(action)
        && (!('retire' in action) || action.retire !== true)) return fail('retirement_required')
      const changed = await changeDevT3Thread(tx, client, action, page, link)
      if (!changed.ok) return changed.code === 'unknown' ? unknown : fail(changed.code)
      const outcome = { state: 'completed', output: { workUnit: unit.id, session: link.id } } as const
      await saveWorkflowEffect(tx, id, version, operation, outcome)
      return outcome
    }, { timeout: 45_000 })
    if (result.state !== 'completed') return result
    outcomes.push(result)
  }
  return { state: 'completed', output: outcomes.map(result => result.output) }
}
