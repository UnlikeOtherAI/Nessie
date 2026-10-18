import type { Prisma } from '@prisma/client'
import { capturedExecutorSourcesWithdrawn } from './captured-executor-source-custody.js'
import { closeWithdrawnCodingNamespaces } from './uoa-executor-coding-withdrawal.js'

/** Withdraw exact human sources without revoking machine custody or another source's work. */
export const revokeCapturedExecutorGrants = async (
  tx: Prisma.TransactionClient, proofIds: readonly string[], now: Date,
): Promise<void> => {
  if (!proofIds.length) return
  const captured = proofIds.flatMap(id => [
    { humanAuthority: { path: ['actionContext', 'uoaIdentity', 'assuranceCredentialId'], equals: id } },
    { humanAuthority: { path: ['actionContext', 'authorizerOrigin', 'uoaIdentity', 'assuranceCredentialId'], equals: id } },
  ])
  await tx.executorCommand.updateMany({ where: { OR: captured, cancelRequestedAt: null,
    state: { in: ['leased', 'accepted', 'started'] } }, data: { cancelRequestedAt: now } })
  const bindings = await tx.executorBinding.findMany({ where: { OR: captured },
    select: { leaseId: true, sessionId: true } })
  const allWithdrawn = (rows: { humanAuthority: unknown }[]) => capturedExecutorSourcesWithdrawn(tx, rows, now)
  const leaseIds = [...new Set(bindings.flatMap(binding => binding.leaseId ? [binding.leaseId] : []))]
  for (const id of leaseIds) {
    const sources = await tx.executorBinding.findMany({ where: { leaseId: id }, select: { humanAuthority: true } })
    if (await allWithdrawn(sources)) await tx.executorConversationLease.updateMany({ where: { id, endedAt: null },
      data: { endedAt: now, endedReason: 'access_revoked' } })
  }
  const sessionIds = [...new Set(bindings.flatMap(binding => binding.sessionId ? [binding.sessionId] : []))]
  for (const id of sessionIds) {
    const sources = await tx.executorBinding.findMany({ where: { sessionId: id }, select: { humanAuthority: true } })
    if (await allWithdrawn(sources)) await tx.executorSession.updateMany({
      where: { id, status: { in: ['pending', 'active'] } }, data: { status: 'stopped' } })
  }
  await closeWithdrawnCodingNamespaces(tx, proofIds, now)
}
