import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

/** Withdraw exact human sources without revoking machine custody or another source's work. */
export const revokeCapturedExecutorGrants = async (
  tx: Prisma.TransactionClient, proofIds: readonly string[], now: Date,
): Promise<void> => {
  if (!proofIds.length) return
  const captured = proofIds.map(id => ({ humanAuthority: {
    path: ['actionContext', 'uoaIdentity', 'assuranceCredentialId'], equals: id,
  } }))
  await tx.executorCommand.updateMany({ where: { OR: captured, cancelRequestedAt: null,
    state: { in: ['leased', 'accepted', 'started'] } }, data: { cancelRequestedAt: now } })
  const bindings = await tx.executorBinding.findMany({ where: { OR: captured },
    select: { leaseId: true, sessionId: true } })
  const denied = new Set(proofIds)
  const allDenied = (rows: { humanAuthority: unknown }[]) => rows.length > 0 && rows.every(row => {
    const parsed = AuthorizedActionContextSchema.safeParse(row.humanAuthority)
    const source = parsed.success ? parsed.data.actionContext.uoaIdentity?.assuranceCredentialId : undefined
    return source !== undefined && denied.has(source)
  })
  const leaseIds = [...new Set(bindings.flatMap(binding => binding.leaseId ? [binding.leaseId] : []))]
  for (const id of leaseIds) {
    const sources = await tx.executorBinding.findMany({ where: { leaseId: id }, select: { humanAuthority: true } })
    if (allDenied(sources)) await tx.executorConversationLease.updateMany({ where: { id, endedAt: null },
      data: { endedAt: now, endedReason: 'access_revoked' } })
  }
  const sessionIds = [...new Set(bindings.flatMap(binding => binding.sessionId ? [binding.sessionId] : []))]
  for (const id of sessionIds) {
    const sources = await tx.executorBinding.findMany({ where: { sessionId: id }, select: { humanAuthority: true } })
    if (allDenied(sources)) await tx.executorSession.updateMany({
      where: { id, status: { in: ['pending', 'active'] } }, data: { status: 'stopped' } })
  }
}
