import type { Prisma, PrismaClient } from '@prisma/client'
import { executorCodingSessionOwnerKey, reportedExecutorCodingSessions, type ExecutorCodingSessionOwner } from '@nessie/db'
import { AuthorizedActionContextSchema, ExecutorCodingSessionsFactsSchema, matchesActorAuthorityReference,
  TICKET_WORK_PURPOSE, type AuthorizedActionContext, type ExecutorCodingSessionsFacts } from '@nessie/schemas'
import { assertExecutorCommandBindingCurrent } from './executor-command-fence.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner,
  type PreparedExecutorPrivateSessionOwner } from './executor-private-session-owner.js'
import { ticketWorkSessionOriginsOf } from './ticket-work-session-origins.js'

type Target = { bindingId: string; runId: string; executorId: string }
type Db = PrismaClient | Prisma.TransactionClient
const denied = () => new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'Ticket coding access is no longer available.')

type TicketAgent = AuthorizedActionContext & { actionContext: { ticketWorkId: string } }
export const isLocalTicketAgent = (actor?: AuthorizedActionContext): actor is TicketAgent =>
  actor?.actor.actorType === 'agent' && actor.actionContext.purpose === TICKET_WORK_PURPOSE
  && Boolean(actor.actionContext.ticketWorkId && actor.tenant.teamId)
  && !actor.actionContext.effectiveUserId && !actor.actionContext.uoaIdentity

/** The binder captured this computer's owner for this operation. The run and command still belong to the agent. */
type TicketCodingAccess = {
  actor: AuthorizedActionContext
  receipt: PreparedExecutorPrivateSessionOwner | null
  executorId: string
  owner: ExecutorCodingSessionOwner
  facts: ExecutorCodingSessionsFacts
}
export const localTicketCodingOwner = async (
  db: Db, actor: AuthorizedActionContext, target: Target,
): Promise<TicketCodingAccess> => {
  if (!isLocalTicketAgent(actor)) throw denied()
  const binding = await db.executorBinding.findFirst({ where: { id: target.bindingId, runId: target.runId,
    executorId: target.executorId, operationKey: 'mcp.call', ticketWorkId: actor.actionContext.ticketWorkId,
    originalOwnerGeneration: null, standingPolicyId: null, leaseId: null,
    run: { agentId: actor.actor.actorId, ticketWorkId: actor.actionContext.ticketWorkId, principalUserId: null },
    executor: { scopeKind: 'private', organizationId: actor.tenant.organizationId, organization: { externalOrgId: null } } },
  select: { humanAuthority: true, codingSessionOwnerKey: true, run: { select: { authorizationOrigin: true } },
    capabilityRevision: { select: { descriptor: true } } } })
  if (!binding || !matchesActorAuthorityReference(binding.run.authorizationOrigin, actor)) throw denied()
  const captured = AuthorizedActionContextSchema.safeParse(binding.humanAuthority)
  if (!captured.success || captured.data.actor.actorType !== 'user' || captured.data.actionContext.uoaIdentity
    || captured.data.actionContext.effectiveUserId
    || captured.data.tenant.organizationId !== actor.tenant.organizationId
    || captured.data.tenant.teamId !== actor.tenant.teamId) throw denied()
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(
    (binding.capabilityRevision.descriptor as { codingSessions?: unknown } | null)?.codingSessions)
  if (!facts.success) throw denied()
  const { owner } = await assertExecutorCommandBindingCurrent(db, target.bindingId, { actorContext: actor })
  if (!owner.contextId || owner.agentId !== actor.actor.actorId || owner.actorUserId !== captured.data.actor.actorId
    || binding.codingSessionOwnerKey !== executorCodingSessionOwnerKey(target.executorId, owner)) throw denied()
  const receipt = await prepareExecutorPrivateSessionOwner(db, captured.data, target.executorId)
  const current = await consumeExecutorPrivateSessionOwner(db, captured.data, target.executorId, receipt)
  if (!current || current.generationId !== null || await db.executorCodingSessionCloseRequest.findFirst({
    where: { executorId: target.executorId, ownerKey: binding.codingSessionOwnerKey, OR: [{ reason: 'access_revoked' }, { sessionId: null }],
      resolvedAt: null }, select: { id: true } })) throw denied()
  return { actor: captured.data, receipt, executorId: target.executorId, facts: facts.data, owner }
}

export const localTicketCodingBindingAvailable = async (db: Db, actor: AuthorizedActionContext,
  target: Target): Promise<boolean> => {
  try {
    if ('$transaction' in db) await db.$transaction(tx => localTicketCodingOwner(tx, actor, target))
    else await localTicketCodingOwner(db, actor, target)
    return true
  } catch (error) {
    if (error instanceof ExecutorError) return false
    throw error
  }
}

const managedSessionTools = new Set(['session_status', 'session_send', 'session_review', 'session_interrupt',
  'session_close', 'session_question_answer', 'session_question_status'])

/** The unbound host also serves personal and external sessions. Only ticket-managed operations reach it here. */
export const assertLocalTicketCodingOperation = async (db: Db,
  access: TicketCodingAccess, workId: string, args: Record<string, unknown>) => {
  const input = args.arguments as Record<string, unknown> | undefined
  if (args.server !== access.facts.serverName || typeof args.tool !== 'string' || !input) throw denied()
  if (args.tool === 'session_list' && input.managedOnly === true) return
  if (args.tool === 'session_start' && (input.agent === 'claude' || input.agent === 'codex')
    && access.facts.agents.includes(input.agent) && typeof input.root === 'string'
    && access.facts.rootNames.includes(input.root)) return
  if (args.tool.startsWith('session_question_') && !access.facts.ticketQuestions) throw denied()
  if (!managedSessionTools.has(args.tool) || typeof input.sessionId !== 'string') throw denied()
  const work = await db.agentTicketWork.findFirst({ where: { id: workId, sessionIds: { has: input.sessionId } },
    select: { sessionOrigins: true } })
  const origin = ticketWorkSessionOriginsOf(work?.sessionOrigins)[input.sessionId]
  if (origin?.executorId !== access.executorId || origin.actorUserId !== access.owner.actorUserId
    || origin.contextId !== access.owner.contextId) throw denied()
  if (args.tool.startsWith('session_question_') && input.role !== (origin.role ?? 'implementer')) throw denied()
  const ownerKey = executorCodingSessionOwnerKey(access.executorId, access.owner)
  const [executor, withdrawn] = await Promise.all([
    db.executor.findUnique({ where: { id: access.executorId }, select: { localMcp: true } }),
    db.executorCodingSessionCloseRequest.findFirst({ where: { executorId: access.executorId, ownerKey,
      OR: [{ sessionId: input.sessionId }, { sessionId: null, resolvedAt: null }] }, select: { id: true } }),
  ])
  if (withdrawn || reportedExecutorCodingSessions(executor?.localMcp).some(row => row.sessionId === input.sessionId
    && (row.ownerKey !== ownerKey || row.origin === 'external' || row.agent === 'terminal' || row.status === 'closed'))) throw denied()
}
