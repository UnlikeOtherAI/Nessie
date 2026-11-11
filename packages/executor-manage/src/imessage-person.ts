import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  ExecutorIMessageStateSchema,
  type AuthorizedActionContext,
  type ExecutorIMessageStatus,
} from '@nessie/schemas'

import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { resolveExecutorLocalTeam } from './folder-sync-authority.js'
import {
  executorIsOwnersAlone, executorRunsMacos, IMESSAGE_EXECUTOR_SELECT, imessageInForce, type IMessageExecutor,
} from './imessage-state.js'

type Client = PrismaClient | Prisma.TransactionClient

/**
 * The owner's side of iMessage on a Mac (docs/standards/imessage.md). Only the
 * computer's pairing owner reads or switches it: their private messages are
 * nobody else's business, an organisation owner or admin included. Anyone
 * else, and a computer outside the selected team, is `NOT_FOUND`.
 */
const callerOf = (actor: AuthorizedActionContext): string | null =>
  actor.actor.actorType === 'user' ? actor.actor.actorId : null

const loadOwned = async (client: Client, actor: AuthorizedActionContext, executorId: string) => {
  const userId = callerOf(actor)
  const notFound = new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Computer not found.')
  if (!userId) throw notFound
  const executor = await client.executor.findFirst({
    where: {
      id: executorId, organizationId: actor.tenant.organizationId, removedAt: null, pairingOwnerUserId: userId,
      AND: [await executorInSelectedTeamWhere(client, actor.tenant)],
    },
    select: IMESSAGE_EXECUTOR_SELECT,
  })
  if (!executor) throw notFound
  const row = await client.executorIMessage.findUnique({ where: { executorId } })
  return { executor, row, userId }
}

const statusOf = async (
  client: Prisma.TransactionClient, executor: IMessageExecutor,
  row: Awaited<ReturnType<typeof loadOwned>>['row'],
): Promise<ExecutorIMessageStatus> => {
  const mac = executorRunsMacos(executor.platformFacts)
  const alone = mac && await executorIsOwnersAlone(client, executor)
  const inForce = await imessageInForce(client, executor, row)
  return {
    available: mac && alone,
    unavailableReason: !mac ? 'not_mac' : alone ? null : 'shared',
    enabled: row?.enabled === true,
    inForce,
    enabledAt: row?.enabled && row.enabledAt ? row.enabledAt.toISOString() : null,
    // The Mac's report means something only while it is switched on.
    state: inForce ? ExecutorIMessageStateSchema.safeParse(row?.machineState).data ?? null : null,
    stateAt: inForce ? row?.machineStateAt?.toISOString() ?? null : null,
    lastDeliveredAt: row?.lastDeliveredAt?.toISOString() ?? null,
    reachable: executorTakesWork(executor, new Date()),
  }
}

export const readExecutorIMessage = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<ExecutorIMessageStatus> => prisma.$transaction(async (tx) => {
  const { executor, row } = await loadOwned(tx, actor, executorId)
  return statusOf(tx, executor, row)
})

/**
 * The switch. On: only on a Mac that is its owner's alone, recorded with the
 * team it belongs to and the moment, from which the Mac delivers. Off: the Mac
 * hears it at once (the row's trigger rings its heartbeat) and reads nothing
 * more. Answers the status and whether it was turned on just now, so the
 * route can extend the agents already on this computer to the new operation.
 */
export const setExecutorIMessage = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: { executorId: string; enabled: boolean },
  now = new Date(),
): Promise<{ status: ExecutorIMessageStatus; turnedOn: boolean }> => prisma.$transaction(async (tx) => {
  const { executor, row, userId } = await loadOwned(tx, actor, input.executorId)
  if (!executorRunsMacos(executor.platformFacts)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'iMessage is only on a Mac.')
  }
  if (input.enabled && !await executorIsOwnersAlone(tx, executor)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID,
      'iMessage is only on a computer that is yours alone. Make it "Just me" first.')
  }
  const team = await resolveExecutorLocalTeam(tx, executor)
  if (!team) throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Computer not found.')
  const turnedOn = input.enabled && row?.enabled !== true
  if (row?.enabled === input.enabled && row.teamId === team.id) {
    return { status: await statusOf(tx, executor, row), turnedOn }
  }
  const data = {
    enabled: input.enabled, teamId: team.id, ownerUserId: userId, organizationId: executor.organizationId,
    ...(turnedOn ? { enabledAt: now } : {}),
    ...(input.enabled ? {} : { healthReason: null }),
  }
  const saved = await tx.executorIMessage.upsert({
    where: { executorId: executor.id },
    create: { executorId: executor.id, ...data, enabledAt: input.enabled ? now : null },
    update: data,
  })
  await writeAuditEntryInTransaction(tx, {
    action: input.enabled ? 'executor.imessage.enabled' : 'executor.imessage.disabled',
    actorId: userId, actorType: 'user', organizationId: executor.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executor.id,
    metadata: {},
  })
  return { status: await statusOf(tx, executor, saved), turnedOn }
})

/** The agents assigned to this computer now: switching iMessage on extends each to the new operation. */
export const executorAssignedAgentIds = async (client: Client, executorId: string): Promise<string[]> =>
  (await client.executorAgentOperationGrant.findMany({
    where: { executorId, state: 'allowed' }, select: { agentId: true }, distinct: ['agentId'],
  })).map((grant) => grant.agentId)
