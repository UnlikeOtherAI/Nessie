import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  ExecutorIMessageStateSchema,
  type AuthorizedActionContext,
  type ExecutorIMessageStatus,
} from '@nessie/schemas'

import { lockExecutorMutation } from './executor-access-mutations.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorTakesWork } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { resolveExecutorLocalTeam } from './folder-sync-authority.js'
import {
  executorIsOwnersAlone, executorRunsMacos, IMESSAGE_EXECUTOR_SELECT, imessageAddressOf, imessageInForce,
  reportedIMessageAddresses, type IMessageExecutor,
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
    addresses: reportedIMessageAddresses(row?.addresses),
    address: row ? imessageAddressOf(row) : null,
    mode: row?.mode === 'assistant' ? 'assistant' : 'clients',
    sendsFrom: inForce && row?.newConversationsFrom && row.newConversationsFrom !== imessageAddressOf(row)
      ? row.newConversationsFrom : null,
    commsEndpointId: row?.commsEndpointId ?? null,
  }
}

/** What the owner-only Clients channel is made from; `@nessie/team-admin` owns the channel itself. */
export type IMessageChannelTarget = {
  executorId: string; organizationId: string; teamId: string; ownerUserId: string; address: string | null
  commsEndpointId: string | null
}
export type IMessageChannelEnsurer = (tx: Prisma.TransactionClient, target: IMessageChannelTarget) => Promise<string>
/**
 * Gives (`allowed`) or takes back (`denied`) `imessage.send` for the owner's own
 * Personal Assistant on this Mac, inside the switch's transaction
 * (`setIMessageAssistantAccessInTransaction` in `@nessie/team-admin`).
 */
export type IMessageAssistantAccessSetter = (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  input: { executorId: string; ownerUserId: string; state: 'allowed' | 'denied' },
) => Promise<void>

export const readExecutorIMessage = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<ExecutorIMessageStatus> => prisma.$transaction(async (tx) => {
  const { executor, row } = await loadOwned(tx, actor, executorId)
  return statusOf(tx, executor, row)
})

/**
 * The switch. On: only on a Mac that is its owner's alone, recorded with the
 * team it belongs to and the moment, from which the Mac delivers, and the
 * owner's Personal Assistant given `imessage.send` here — again on every
 * change while on. Off: the Mac hears it at once (the row's trigger rings its
 * heartbeat) and reads nothing more, and the assistant's send is taken back.
 */
export const setExecutorIMessage = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { executorId: string; enabled?: boolean; address?: string; mode?: 'clients' | 'assistant' },
  effects: { ensureChannel: IMessageChannelEnsurer; setAssistantAccess: IMessageAssistantAccessSetter },
  now = new Date(),
): Promise<{ status: ExecutorIMessageStatus; turnedOn: boolean }> => prisma.$transaction(async (tx) => {
  // The computer's own lock, held by every access writer the switch reaches.
  await lockExecutorMutation(tx, input.executorId)
  const { executor, row, userId } = await loadOwned(tx, actor, input.executorId)
  if (!executorRunsMacos(executor.platformFacts)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'iMessage is only on a Mac.')
  }
  const enabled = input.enabled ?? row?.enabled ?? false
  if (enabled && !await executorIsOwnersAlone(tx, executor)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID,
      'iMessage is only on a computer that is yours alone. Make it "Just me" first.')
  }
  if (input.address !== undefined
    && !reportedIMessageAddresses(row?.addresses).some((entry) => entry.address === input.address)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'Choose one of the addresses this Mac reported.')
  }
  const team = await resolveExecutorLocalTeam(tx, executor)
  if (!team) throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Computer not found.')
  const turnedOn = enabled && row?.enabled !== true
  const data = {
    enabled, teamId: team.id, ownerUserId: userId, organizationId: executor.organizationId,
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.mode !== undefined ? { mode: input.mode } : {}),
    ...(turnedOn ? { enabledAt: now } : {}),
    ...(enabled ? {} : { healthReason: null }),
  }
  let saved = await tx.executorIMessage.upsert({
    where: { executorId: executor.id },
    create: { executorId: executor.id, ...data, enabledAt: enabled ? now : null },
    update: data,
  })
  // Clients mode: the owner-only channel exists from the moment it is in force,
  // so its doorway works before the first message arrives.
  if (saved.enabled && saved.mode === 'clients' && await imessageInForce(tx, executor, saved)) {
    const commsEndpointId = await effects.ensureChannel(tx, {
      executorId: executor.id, organizationId: executor.organizationId, teamId: saved.teamId,
      ownerUserId: saved.ownerUserId, address: imessageAddressOf(saved), commsEndpointId: saved.commsEndpointId,
    })
    if (commsEndpointId !== saved.commsEndpointId) {
      saved = await tx.executorIMessage.update({ where: { executorId: executor.id }, data: { commsEndpointId } })
    }
  }
  // The owner's Personal Assistant sends with no Agents-tab step; no other agent ever does.
  if (saved.enabled || row?.enabled) {
    await effects.setAssistantAccess(tx, actor, { executorId: executor.id, ownerUserId: userId,
      state: saved.enabled ? 'allowed' : 'denied' })
  }
  await writeAuditEntryInTransaction(tx, {
    action: input.enabled === undefined ? 'executor.imessage.updated'
      : input.enabled ? 'executor.imessage.enabled' : 'executor.imessage.disabled',
    actorId: userId, actorType: 'user', organizationId: executor.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executor.id,
    metadata: { ...(input.mode ? { mode: input.mode } : {}), ...(input.address ? { addressChanged: true } : {}) },
  })
  return { status: await statusOf(tx, executor, saved), turnedOn }
})
