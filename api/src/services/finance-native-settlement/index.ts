import type { Prisma, PrismaClient } from '@prisma/client'
import { FinanceIssuerConfigurationSchema, type AuthorizedActionContext, type FinanceNativeReceipt } from '@nessie/schemas'
import { FINANCE_NATIVE_ALL_ISSUER_RULESETS } from '@nessie/schemas/finance-native-rules'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, requireFinanceNativeIssuerVersion, financeNativeHash,
  financeNativeInputCommitment, FinanceNativeCoreError, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { FinanceNativeSettlementCommitSchema, type FinanceNativeSettlementCommit } from './contract.js'
import { FinanceNativeSettlementError, refuseSettlement } from './errors.js'
import { PreparedSettlementSources, reviewSettlementSources, reviewSettlementProposalSources } from './sources.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'

export * from './contract.js'
export { FinanceNativeSettlementError } from './errors.js'
export { createFinanceNativeSettlementReadService } from './read.js'
export type { FinanceNativeSettlementReadService, FinanceNativeSettlementInventory,
  FinanceNativeSettlementDetail } from './read.js'
/** Trusted composition only. Transport bodies never contain this request-scoped private preparation. */
export type FinanceNativeSettlementRuntime = Partial<FinanceNativeRuntime>
  & { settlementSources?: PreparedSettlementSources }

export async function reviewFinanceNativeSettlementState(
  context: Pick<FinanceNativeTransaction, 'tx' | 'organizationId' | 'teamId' | 'ledgerId'>,
  command: FinanceNativeSettlementCommit,
) {
  const version = await requireFinanceNativeIssuerVersion(context, command.issuer)
  const configuration = FinanceIssuerConfigurationSchema.parse(version.configuration)
  if (financeNativeHash(configuration) !== version.configurationHash
    || financeNativeHash(configuration.reference) !== financeNativeHash(command.issuer))
    throw new FinanceNativeCoreError('evidence_mismatch')
  const rules = FINANCE_NATIVE_ALL_ISSUER_RULESETS.find(candidate =>
    financeNativeHash(candidate.reference) === financeNativeHash(configuration.ruleset)
    && candidate.issuingCountryCode === configuration.issuingCountryCode)
  if (!rules?.supportedCurrencyCodes.includes(command.money.currency)) return refuseSettlement('currency_unsupported')
  const [clock] = await context.tx.$queryRaw<Array<{ today: string }>>`SELECT
    to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS today`
  if (!clock || command.receivedDate < '0001-01-01' || command.receivedDate > clock.today)
    return refuseSettlement('received_date_invalid')
  if (await context.tx.financeNativeSettlement.findFirst({ where: { ledgerId: context.ledgerId,
    sourceKey: command.evidence.sourceKey }, select: { id: true } })) return refuseSettlement('source_collision')
  if (await context.tx.financeNativeSettlement.findFirst({
    where: { ledgerId: context.ledgerId, id: command.settlementId }, select: { id: true } })) return refuseSettlement('settlement_collision')
  return version.configurationHash
}

/** Fixed effect seam. The core owns locking, original-key replay, authority, receipt and event. */
export const recordFinanceNativeSettlement = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeSettlementRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>) =>
  executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeSettlementCommitSchema, action: 'settlement.record',
  prepare: async (context, command) => {
    await reviewFinanceNativeSettlementState(context, command)
    const sources = runtime?.settlementSources
    if (!(sources instanceof PreparedSettlementSources) || !sources.matches(db, actor, context.inputHash))
      return refuseSettlement('source_preparation_required')
    if (financeNativeHash(sources.review()) !== financeNativeHash(command.reviewed))
      return refuseSettlement('source_changed')
    await sources.fence(context)
    // The landed evidence DTO cannot retain the reviewed holder/version. Never accept only its UUID.
    if (command.evidence.attachmentId !== null) return refuseSettlement('source_retention_unavailable')
    const money = normalizeFinanceMoney(command.money)
    return { resultId: command.settlementId, apply: async () => {
      await sources.fence(context)
      await context.tx.financeNativeSettlement.create({ data: { id: command.settlementId, ledgerId: context.ledgerId,
        issuerId: command.issuer.issuerId, issuerVersion: command.issuer.configurationVersion,
        debtorBindingId: command.debtor.authorityBindingId, economicDebtor: command.debtor as Prisma.InputJsonValue,
        payer: command.payer as Prisma.InputJsonValue, currency: money.currency, amount: money.amount,
        receivedDate: new Date(command.receivedDate + 'T00:00:00.000Z'), sourceKey: command.evidence.sourceKey,
        evidence: command.evidence as Prisma.InputJsonValue, operationId: context.operationId } })
    } }
  },
}, runtime?.runId ? { runId: runtime.runId, sourceDelivery: runtime.sourceDelivery } : undefined, approval)

/** Canonical CRM/file preparation stays outside the financial transaction, including on retry. */
export const createFinanceNativeSettlementService = (deps: CrmProfileDeps) => Object.freeze({
  reviewFinanceNativeSettlement: (actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime) =>
    reviewSettlementSources(deps, actor, input, runtime),
  reviewSettlementProposalSources: (actor: AuthorizedActionContext, input: unknown) =>
    reviewSettlementProposalSources(deps, actor, input),
  async recordFinanceNativeSettlement(actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime,
    approval?: FinanceProposalCommit<FinanceNativeReceipt>) {
    const command = FinanceNativeSettlementCommitSchema.parse(input)
    // Probe through the real kernel: an accepted original replays before source/configuration checks.
    // An unaccepted attempt rolls back without an operation/event before doing external source I/O.
    try { return await recordFinanceNativeSettlement(deps.prisma, actor, command, runtime, approval) }
    catch (error) {
      if (!(error instanceof FinanceNativeSettlementError) || error.code !== 'source_preparation_required') throw error
    }
    const { reviewed, ...record } = command
    let sources: PreparedSettlementSources
    try {
      sources = await PreparedSettlementSources.prepare(deps, actor, record,
        financeNativeInputCommitment('settlement.record', command), runtime)
      if (financeNativeHash(sources.review()) !== financeNativeHash(reviewed)) return refuseSettlement('source_changed')
    } catch (error) {
      // Preparation may race a successful exact attempt. Only the kernel decides committed replay/collision.
      try { return await recordFinanceNativeSettlement(deps.prisma, actor, command, runtime, approval) }
      catch (replayError) {
        if (replayError instanceof FinanceNativeSettlementError && replayError.code === 'source_preparation_required')
          throw error
        throw replayError
      }
    }
    // The core replays again if another exact attempt committed during preparation or source I/O.
    return recordFinanceNativeSettlement(deps.prisma, actor, command,
      { ...runtime, settlementSources: sources }, approval)
  },
})
export type FinanceNativeSettlementService = ReturnType<typeof createFinanceNativeSettlementService>
