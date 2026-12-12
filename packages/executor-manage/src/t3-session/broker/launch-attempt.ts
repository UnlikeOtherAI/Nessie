import type { Prisma } from '@prisma/client'
import { requireT3 } from './validation.js'

type Identity = { executorId: string; environmentId: string; correlationId: string; commandId: string }

/** Existing durable identities are the first-dispatch fence, including after
 * spool cleanup. This lookup does not authorize a caller or a new dispatch.
 */
export async function readT3LaunchAttempt(tx: Prisma.TransactionClient, identity: Identity) {
  const { executorId, environmentId, correlationId, commandId } = identity
  const key = { executorId, environmentId, correlationId }
  const relay = await tx.executorT3Relay.findUnique({ where: { executorId_environmentId_correlationId: key } })
  const inspection = await tx.executorT3ExecutionInspection.findUnique({
    where: { executorId_environmentId_correlationId: key } })
    ?? await tx.executorT3ExecutionInspection.findFirst({ where: { executorId: key.executorId,
      environmentId: key.environmentId, challenge: { path: ['commandId'], equals: commandId } } })
  const delivery = await tx.executorT3Delivery.findUnique({ where: { executorId_environmentId_correlationId: key } })
  const receipt = await tx.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: {
    executorId: key.executorId, environmentId: key.environmentId, commandId } } })
  return { relay, inspection, delivery, receipt, recorded: Boolean(relay || inspection || delivery || receipt) }
}

/** Call under the existing executor lock before creating a fresh inspection.
 * A second caller cannot attach to the creator's command, even with its reader.
 */
export async function requireUnrecordedT3Launch(tx: Prisma.TransactionClient, identity: Identity) {
  requireT3(!(await readT3LaunchAttempt(tx, identity)).recorded, 'T3_LAUNCH_RECONCILIATION_REQUIRED')
}
