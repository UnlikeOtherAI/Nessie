import { Prisma } from '@prisma/client'
import { acquireAgentToolPolicyLock, isExplicitToolGranted } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorT3ToolOperations, type ExecutorT3Method,
  type ExecutorT3ToolOperation } from '@nessie/schemas/t3-session'

export type CodingSessionActorGrantInput = {
  scope: 'coding_sessions_read' | 'coding_sessions_execute'
  method: ExecutorT3Method | 'orchestration.shellSnapshot'
  command?: ExecutorT3ToolOperation['command']
}

const denied = () => Object.assign(new Error('Coding session tool permission is unavailable.'),
  { code: 'CODING_SESSION_ACTOR_GRANT_REQUIRED' })

/** One operation-to-registry mapping for admission and ordered broker locks. */
export const codingSessionActorGrantKeys = (input: CodingSessionActorGrantInput): string[] | null => {
  if (input.method === 'orchestration.shellSnapshot') {
    if (input.scope !== 'coding_sessions_read' || input.command !== undefined) return null
    return [input.scope, 't3_session_http_orchestration_shellSnapshot']
  }
  const operation = executorT3ToolOperations().find(candidate => candidate.kind === 'finite'
    && candidate.method === input.method && candidate.command === input.command)
  if (!operation) return null
  const expected = operation.receipt === 'none' ? 'coding_sessions_read' : 'coding_sessions_execute'
  if (input.scope !== 'coding_sessions_read' && input.scope !== 'coding_sessions_execute'
    || operation.receipt !== 'conditional-refresh' && input.scope !== expected) return null
  return [input.scope, operation.name]
}

/** Full actor/source admission is separate. This boundary never derives a human or external credential. */
const grantTarget = (actor: AuthorizedActionContext, input: CodingSessionActorGrantInput) => {
  if (!actor.tenant.teamId || actor.actionContext.agentCredentialId || actor.actor.actorType === 'service') return null
  const agentId = actor.actor.actorType === 'agent' ? actor.actor.actorId : actor.actionContext.agentId
  if (!agentId || actor.actionContext.agentId && actor.actionContext.agentId !== agentId) return null
  if (actor.actor.actorType === 'user' && actor.actionContext.effectiveUserId
    && actor.actionContext.effectiveUserId !== actor.actor.actorId) return null
  const keys = codingSessionActorGrantKeys(input)
  return keys ? { agentId, keys } : null
}

const readPredicate = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  target: NonNullable<ReturnType<typeof grantTarget>>): Promise<boolean> => {
  const agent = await tx.agent.findUnique({ where: { id: target.agentId },
    select: { organizationId: true, deletedAt: true, toolPolicy: true } })
  if (!agent || agent.deletedAt || agent.organizationId !== actor.tenant.organizationId
    || target.keys.some(key => !isExplicitToolGranted(agent.toolPolicy, key))) return false
  const entries = await tx.toolRegistryEntry.findMany({ where: {
    organizationId: actor.tenant.organizationId, scopeKey: 'builtin', toolId: { in: target.keys },
    builtin: true, handlerKind: 'builtin', enabled: true, status: 'active',
  }, select: { toolId: true } })
  return target.keys.every(key => entries.some(entry => entry.toolId === key))
}

/**
 * Internal grants only. Call BEFORE executor/source locks on every admission,
 * dispatch and pull. Null means policy has no intrinsic expiry, never a lease.
 * The caller resolves scope from the exact decoded original input, including
 * vcs.listRefs refresh, and separately admits the actual actor and ALL targets.
 */
export async function consumeCodingSessionActorGrant(tx: Prisma.TransactionClient,
  actualActor: AuthorizedActionContext, input: CodingSessionActorGrantInput): Promise<Date | null> {
  const target = grantTarget(actualActor, input)
  if (!target) throw denied()
  await acquireAgentToolPolicyLock(tx, target.agentId)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agents WHERE id = ${target.agentId}::uuid FOR SHARE`)
  // Registry enable/status changes also invalidate grants. Lock actual rows;
  // never upsert an absent capability while attempting to consume it.
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM tool_registry_entries
    WHERE organization_id = ${actualActor.tenant.organizationId}::uuid
      AND scope_key = 'builtin' AND tool_id IN (${Prisma.join(target.keys)})
    ORDER BY id FOR SHARE
  `)
  if (!await readPredicate(tx, actualActor, target)) throw denied()
  return null
}

/** Unlocked liveness snapshot for source-held checks. True is never admission or a receipt. */
export async function readCodingSessionActorGrantStatus(tx: Prisma.TransactionClient,
  actualActor: AuthorizedActionContext, input: CodingSessionActorGrantInput): Promise<boolean> {
  const target = grantTarget(actualActor, input)
  return target !== null && await readPredicate(tx, actualActor, target)
}
