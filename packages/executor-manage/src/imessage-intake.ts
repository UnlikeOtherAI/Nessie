import type { Prisma, PrismaClient } from '@prisma/client'
import type { ExecutorDaemonIMessageRequest, ExecutorIMessageIncoming, ExecutorIMessageSwitch } from '@nessie/schemas'

import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { resolveExecutorLocalTeam } from './folder-sync-authority.js'
import { IMESSAGE_EXECUTOR_SELECT, imessageInForce } from './imessage-state.js'

/** Where a batch lands: the owner's own home in the team the switch was turned on in. */
export type IMessageInboxTarget = {
  executorId: string; organizationId: string; teamId: string; ownerUserId: string
  messages: readonly ExecutorIMessageIncoming[]
}

/**
 * A Mac's batch of received iMessages (docs/standards/imessage.md), admitted
 * exactly as its command poll is: fresh, on its current connection, signed by
 * its machine key under `nessie.executor.daemon.imessage.v1`. Then, in the same
 * transaction, only while iMessage is in force — switched on by the pairing
 * owner of a computer that is still theirs alone, in the team it was turned on
 * in — `store` writes the messages; anything older than the switch is
 * acknowledged and never stored. Out of force, nothing is stored and the
 * answer's switch tells the Mac to stop. `store` is injected because the
 * owner's home belongs to `@nessie/team-admin`, which this package sits below.
 */
export const deliverExecutorIMessages = async <Saved>(
  prisma: PrismaClient,
  body: ExecutorDaemonIMessageRequest,
  store: (tx: Prisma.TransactionClient, target: IMessageInboxTarget) => Promise<Saved[]>,
  now = new Date(),
): Promise<{ stored: string[]; switch: ExecutorIMessageSwitch; saved: Saved[]; organizationId: string }> => {
  const { signature, ...payload } = body
  return authorizeExecutorDaemonControlCall(prisma, {
    connectionEpoch: body.connectionEpoch, executorId: body.executorId, observedAt: body.observedAt,
    payload, signature, type: 'imessage',
  }, async (tx) => {
    const executor = await tx.executor.findUniqueOrThrow({
      where: { id: body.executorId }, select: IMESSAGE_EXECUTOR_SELECT,
    })
    const row = await tx.executorIMessage.findUnique({ where: { executorId: executor.id } })
    const team = row ? await resolveExecutorLocalTeam(tx, executor) : null
    if (!row?.enabledAt || !team || team.id !== row.teamId || !await imessageInForce(tx, executor, row)) {
      return { stored: [], switch: { enabled: false, since: null }, saved: [], organizationId: executor.organizationId }
    }
    const since = row.enabledAt
    const due = body.messages.filter((message) => new Date(message.receivedAt) >= since)
    const saved = due.length === 0 ? [] : await store(tx, {
      executorId: executor.id, organizationId: executor.organizationId, teamId: row.teamId,
      ownerUserId: row.ownerUserId, messages: due,
    })
    if (due.length > 0) {
      await tx.executorIMessage.update({ where: { executorId: executor.id }, data: { lastDeliveredAt: now } })
    }
    return {
      stored: body.messages.map((message) => message.guid),
      switch: { enabled: true, since: since.toISOString() },
      saved,
      organizationId: executor.organizationId,
    }
  }, now)
}
