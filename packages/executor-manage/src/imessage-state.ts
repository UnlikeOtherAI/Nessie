import type { Prisma } from '@prisma/client'
import {
  ExecutorIMessageAddressSchema,
  ExecutorPlatformFactsSchema,
  type ExecutorIMessageAddress,
  type ExecutorIMessageReport,
  type ExecutorIMessageState,
  type ExecutorIMessageSwitch,
} from '@nessie/schemas'

type Tx = Prisma.TransactionClient

/**
 * iMessage on a Mac (docs/standards/imessage.md): who may have it, what the
 * Mac is told, and what Nessie keeps of what the Mac reports.
 */

/** The reports that name a missing permission or sign-in; each raises one alert when it starts. */
export const IMESSAGE_HEALTH_REASONS = [
  'needs_full_disk_access', 'needs_automation', 'messages_not_signed_in', 'sends_from_other_address',
] as const satisfies readonly ExecutorIMessageState[]
export type IMessageHealthReason = (typeof IMESSAGE_HEALTH_REASONS)[number]

export const imessageHealthEventKey = (executorId: string, healthRevision: number): string =>
  `imessage-health:${executorId}:${healthRevision}`

export type IMessageExecutor = {
  id: string; organizationId: string; scopeKind: string; pairingOwnerUserId: string
  pairingTeamId: string | null; platformFacts: unknown; label: string; status: string
  removedAt: Date | null; lastSeenAt: Date | null; ownerPausedAt: Date | null
}

export const IMESSAGE_EXECUTOR_SELECT = {
  id: true, organizationId: true, scopeKind: true, pairingOwnerUserId: true, pairingTeamId: true,
  platformFacts: true, label: true, status: true, removedAt: true, lastSeenAt: true, ownerPausedAt: true,
} as const

/** Messages exists only on a Mac; nothing about iMessage is offered anywhere else. */
export const executorRunsMacos = (platformFacts: unknown): boolean =>
  ExecutorPlatformFactsSchema.safeParse(platformFacts).data?.platform.os === 'macos'

/**
 * The computer is its owner's alone: private, and shared with no one — not
 * the team, not a project, not a named person. A private-scope computer can
 * still be shared, so the scope alone does not say this.
 */
export const executorIsOwnersAlone = async (
  tx: Pick<Tx, 'executorTeamAccess' | 'executorProjectAccess' | 'executorPrivateAssignment'>,
  executor: Pick<IMessageExecutor, 'id' | 'scopeKind' | 'pairingOwnerUserId'>,
): Promise<boolean> => {
  if (executor.scopeKind !== 'private') return false
  const [team, projects, people] = await Promise.all([
    tx.executorTeamAccess.count({ where: { executorId: executor.id, everyone: true } }),
    tx.executorProjectAccess.count({ where: { executorId: executor.id } }),
    tx.executorPrivateAssignment.count({ where: {
      executorId: executor.id, principalKind: 'user', userId: { not: executor.pairingOwnerUserId },
    } }),
  ])
  return team + projects + people === 0
}

/**
 * Whether iMessage is in force on this Mac now: switched on by the person who
 * is still its pairing owner, on a computer that is still theirs alone. A
 * share made later suspends it without turning the switch off.
 */
export const imessageInForce = async (
  tx: Pick<Tx, 'executorTeamAccess' | 'executorProjectAccess' | 'executorPrivateAssignment'>,
  executor: IMessageExecutor,
  row: { enabled: boolean; enabledAt: Date | null; ownerUserId: string } | null,
): Promise<boolean> => Boolean(row?.enabled && row.enabledAt && !executor.removedAt
  && row.ownerUserId === executor.pairingOwnerUserId && executorRunsMacos(executor.platformFacts)
  && await executorIsOwnersAlone(tx, executor))

/** The Mac's last reported addresses, phone numbers first. */
export const reportedIMessageAddresses = (value: unknown): ExecutorIMessageAddress[] =>
  ExecutorIMessageAddressSchema.array().safeParse(value).data ?? []

/**
 * The address sends come from and the channel is named after: the owner's
 * choice while the Mac still reports it, otherwise the first reported address
 * — a phone number when there is one, since the Mac lists those first.
 */
export const imessageAddressOf = (row: { address: string | null; addresses: unknown }): string | null => {
  const addresses = reportedIMessageAddresses(row.addresses)
  const reported = addresses.length === 0 || addresses.some((entry) => entry.address === row.address)
  if (row.address && reported) return row.address
  return addresses[0]?.address ?? row.address
}

/** The heartbeat answer's `imessage`: present for a Mac, absent for every other computer. */
export const executorIMessageSwitchInTransaction = async (
  tx: Tx, executorId: string,
): Promise<ExecutorIMessageSwitch | undefined> => {
  const executor = await tx.executor.findUnique({ where: { id: executorId }, select: IMESSAGE_EXECUTOR_SELECT })
  if (!executor || !executorRunsMacos(executor.platformFacts)) return undefined
  const row = await tx.executorIMessage.findUnique({ where: { executorId } })
  const mode = row?.mode === 'assistant' ? 'assistant' as const : 'clients' as const
  return await imessageInForce(tx, executor, row)
    ? { enabled: true, since: row!.enabledAt!.toISOString(), address: imessageAddressOf(row!), mode }
    : { enabled: false, since: null, address: null, mode }
}

/**
 * Keeps the Mac's report and claims a health transition: a missing permission
 * or sign-in that starts while the switch is on rings the owner once; one that
 * clears clears the reason. One conditional update on the revision decides,
 * so two replicas never ring twice.
 */
export const recordExecutorIMessageReportInTransaction = async (tx: Tx, input: {
  executorId: string; report: ExecutorIMessageReport | undefined; observedAt: Date
}): Promise<void> => {
  if (!input.report) return
  const row = await tx.executorIMessage.findUnique({ where: { executorId: input.executorId } })
  if (!row) return
  await tx.executorIMessage.update({ where: { executorId: row.executorId }, data: {
    machineState: input.report.state, machineStateAt: input.observedAt,
    ...(input.report.lastDeliveredAt ? { lastDeliveredAt: new Date(input.report.lastDeliveredAt) } : {}),
    ...(input.report.addresses ? { addresses: input.report.addresses as Prisma.InputJsonValue } : {}),
    newConversationsFrom: input.report.newConversationsFrom ?? null,
  } })
  const reason = row.enabled && (IMESSAGE_HEALTH_REASONS as readonly string[]).includes(input.report.state)
    ? input.report.state as IMessageHealthReason : null
  if (reason === row.healthReason) return
  const claimed = await tx.executorIMessage.updateMany({
    where: { executorId: row.executorId, healthRevision: row.healthRevision },
    data: { healthReason: reason, healthRevision: { increment: 1 } },
  })
  if (claimed.count !== 1 || !reason) return
  await tx.userAlert.createMany({ data: [{
    organizationId: row.organizationId, userId: row.ownerUserId, kind: 'executor_imessage',
    executorId: row.executorId, eventKey: imessageHealthEventKey(row.executorId, row.healthRevision + 1),
    metadata: { type: 'health', reason } as Prisma.InputJsonValue,
  }], skipDuplicates: true })
}
