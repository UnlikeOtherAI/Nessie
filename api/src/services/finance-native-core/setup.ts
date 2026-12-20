import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeInputCommitment, freezeFinanceNativeIntent } from './commitment.js'
import { lockFinanceNativeLedger, lockFinanceNativeTeamSetup } from './transaction.js'
import { refuseFinanceNativeCore as refuse } from './errors.js'
import { FinanceEntityError, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

/** Immutable team/issuer identity can prove rejection; an absent operation alone never does. */
export const reconcileFinanceNativeSetup = async (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, entityRef?: FinanceEntityRef) => {
  const command = freezeFinanceNativeIntent(FinanceNativeIssuerSetupSchema.parse(input))
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_issuer', action: 'admin' }, runtime,
    { inspectIssuerNamespace: true })
  const reference = command.configuration.reference
  if (reference.organizationId.toLowerCase() !== access.organizationId.toLowerCase()
    || reference.teamId.toLowerCase() !== access.teamId.toLowerCase()) return refuse('scope_not_found')
  const original = { ledgerId: command.ledgerId, key: command.key,
    inputHash: financeNativeInputCommitment('issuer.configure', command) }
  await access.recheckDelivery(db)
  try {
    const result = await db.$transaction(async tx => {
      await lockFinanceNativeTeamSetup(tx, access.organizationId, access.teamId)
      await lockFinanceNativeLedger(tx, command.ledgerId)
      await access.lockForCommit(tx)
      await access.consume(tx)
      let entityKey: string
      try {
        entityKey = (await resolveFinanceEntityKey(
          tx,
          { organizationId: access.organizationId, teamId: access.teamId },
          entityRef?.entityId ?? entityRef?.entityKey,
        )).entityKey
      } catch (error) {
        if (error instanceof FinanceEntityError) return refuse('scope_not_found')
        throw error
      }
      const ledger = await tx.financeNativeLedger.findFirst({ where: { organizationId: access.organizationId,
        teamId: access.teamId, entityKey }, select: { id: true } })
      if (ledger) await lockFinanceNativeLedger(tx, ledger.id)
      const version = ledger ? await tx.financeNativeIssuerVersion.findFirst({
        where: { ledgerId: ledger.id }, orderBy: { version: 'desc' },
        select: { issuerId: true, version: true } }) : null
      const rejected = ledger && version && (ledger.id !== command.ledgerId.toLowerCase()
        || version.issuerId !== reference.issuerId.toLowerCase())
      const value = FinanceNativeSetupReconciliationSchema.parse(rejected
        ? { status: 'namespace_rejected', original, canonical: { ledgerId: ledger.id,
          issuerId: version.issuerId, configurationVersion: version.version } }
        : { status: 'unresolved', original })
      await access.consume(tx)
      return value
    }, { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 })
    await access.recheckDelivery(db)
    return result
  } catch (error) { await access.recheckDelivery(db); throw error }
}
