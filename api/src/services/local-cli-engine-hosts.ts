import type { Prisma } from '@prisma/client'
import { LOCAL_CLI_ENGINES, type LocalCliEngine, type LocalCliHostResponse,
  type LocalCliWithdrawReason } from '@nessie/schemas'

/** A revoked engine connection stays revoked until its owner pairs the computer again. */
export class LocalCliHostRevokedError extends Error {
  override readonly name = 'LocalCliHostRevokedError'
  constructor() { super('This engine connection was revoked in Nessie.') }
}

/**
 * Offer or withdraw one Claude Code or Codex engine connection of a paired
 * computer (executor/docs/local-cli-engines.md → "Register"). The executor's
 * own pairing fixes the organisation and custodian; nothing in the request can
 * name either. Runs inside the signed, epoch-checked daemon control call.
 */
export const registerLocalCliEngineHost = async (tx: Prisma.TransactionClient, input: {
  executorId: string; engine: LocalCliEngine; profileId: string | null; available: boolean
  /** Present exactly when `available` is false (the request schema refuses anything else). */
  reason?: LocalCliWithdrawReason
}): Promise<LocalCliHostResponse> => {
  const executor = await tx.executor.findUnique({ where: { id: input.executorId },
    select: { id: true, organizationId: true, pairingOwnerUserId: true } })
  if (!executor) throw new Error('Authorized executor disappeared.')
  const where = { executorId: executor.id, role: 'local_cli', cliEngine: input.engine, cliProfileId: input.profileId }
  const existing = await tx.localInferenceHost.findFirst({ where,
    select: { connectionEpoch: true, custodianUserId: true, id: true, organizationId: true, revokedAt: true,
      withdrawnAt: true } })
  if (!input.available) {
    // Switched off, signed out or gone on the computer: the next socket of the
    // old epoch is refused, and agents bound to it say which instead of
    // "offline". The latest reason is kept. An unknown host has nothing to
    // withdraw, and a revoked one is already stopped.
    if (existing && !existing.revokedAt) {
      await tx.localInferenceHost.update({ where: { id: existing.id }, data: {
        withdrawnAt: existing.withdrawnAt ?? new Date(), withdrawnReason: input.reason ?? 'switched_off',
        connectionEpoch: { increment: 1 }, lastSeenAt: null,
      } })
    }
    return { withdrawn: true }
  }
  if (existing) {
    // Custody cannot drift through a re-pairing, and a host revoked in Nessie
    // stays revoked: the computer cannot turn that decision back on.
    if (existing.revokedAt || existing.organizationId !== executor.organizationId
      || existing.custodianUserId !== executor.pairingOwnerUserId) throw new LocalCliHostRevokedError()
    if (existing.withdrawnAt) {
      await tx.localInferenceHost.update({ where: { id: existing.id },
        data: { withdrawnAt: null, withdrawnReason: null } })
    }
    return { connectionEpoch: String(existing.connectionEpoch), hostId: existing.id,
      organizationId: existing.organizationId }
  }
  const created = await tx.localInferenceHost.create({
    data: { ...where, custodianUserId: executor.pairingOwnerUserId, displayLabel: LOCAL_CLI_ENGINES[input.engine].label,
      organizationId: executor.organizationId, transport: 'executor' },
    select: { connectionEpoch: true, id: true, organizationId: true },
  })
  return { connectionEpoch: String(created.connectionEpoch), hostId: created.id,
    organizationId: created.organizationId }
}
