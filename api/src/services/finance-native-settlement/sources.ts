import { Prisma, type PrismaClient } from '@prisma/client'
import { FinanceNativeSettlementRecordSchema, type AuthorizedActionContext, type FinanceClientResolution,
  type FinanceNativeSettlementRecord } from '@nessie/schemas'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { createFinanceClientService } from '../finance-clients/service.js'
import { canonicalFinanceCrmEndpoint } from '../finance-clients/namespace.js'
import { FinanceClientError } from '../finance-clients/errors.js'
import { requireFinanceDraftFile, financeDraftFileSource } from '../finance-drafts/files.js'
import { FinanceDraftError } from '../finance-drafts/errors.js'
import { fenceFinanceDraftReferences } from '../finance-drafts/fence.js'
import { financeNativeHash, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { prepareFinanceNativeAccess, type FinanceNativeRuntime } from '../finance-native-access.js'
import { FinanceNativeSettlementReviewSchema, type FinanceNativeSettlementReview } from './contract.js'
import { refuseSettlement } from './errors.js'

const partyReview = ({ client, provenance }: FinanceClientResolution) => ({
  reference: client.reference,
  role: client.role, authorityVersion: provenance.authorityVersion,
  catalogSchemaVersion: provenance.catalogSchemaVersion,
  schemaVersion: client.schemaVersion, recordVersion: client.recordVersion })
const fileReview = (file: Awaited<ReturnType<typeof requireFinanceDraftFile>>) => {
  const source = financeDraftFileSource(file)
  if (!source || file.removedAt !== null) return refuseSettlement('source_unavailable')
  return { attachmentId: file.id, source, metadataHash: financeNativeHash({ attachmentId: file.id, source,
    storageKey: file.storageKey, filename: file.filename, mime: file.mime, sizeBytes: file.sizeBytes.toString() }) }
}
const sourceFailure = (error: unknown): never => {
  if (error instanceof FinanceClientError || error instanceof FinanceDraftError)
    return refuseSettlement('source_unavailable')
  throw error
}

/** Request-scoped private state. Neither JSON nor a stored receipt reconstructs source admission. */
export class PreparedSettlementSources {
  readonly #db: PrismaClient
  readonly #actor: AuthorizedActionContext
  readonly #inputHash: string
  readonly #review: FinanceNativeSettlementReview
  readonly #resolutions: FinanceClientResolution[]
  readonly #endpoint: string
  readonly #expiresAt: number
  private constructor(db: PrismaClient, actor: AuthorizedActionContext, inputHash: string,
    review: FinanceNativeSettlementReview, resolutions: FinanceClientResolution[],
    endpoint: string, expiresAt: number) {
    this.#db = db; this.#actor = actor; this.#inputHash = inputHash; this.#review = review
    this.#resolutions = resolutions; this.#endpoint = endpoint; this.#expiresAt = expiresAt
    Object.freeze(this)
  }
  static async prepare(deps: CrmProfileDeps, actor: AuthorizedActionContext,
    command: FinanceNativeSettlementRecord, inputHash: string, runtime?: FinanceNativeRuntime,
    action: 'view' | 'create' = 'create') {
    const access = await prepareFinanceNativeAccess(deps.prisma, actor,
      { resourceType: 'finance_settlement', action }, runtime)
    await access.recheckDelivery(deps.prisma)
    try {
      const current = await access.consume(deps.prisma)
      for (const ref of [command.issuer, command.debtor, command.payer.reference].filter(ref => ref !== null))
        if (ref.organizationId !== access.organizationId || ref.teamId !== access.teamId)
          return refuseSettlement('source_unavailable')
      if (!await deps.prisma.financeNativeLedger.findFirst({ where: { id: command.ledgerId,
        organizationId: access.organizationId, teamId: access.teamId }, select: { id: true } }))
        return refuseSettlement('source_unavailable')
      const expiresAt = Date.now() + 15000
      const clients = createFinanceClientService(deps)
      const debtor = await clients.resolve(current, command.debtor)
      const payer = command.payer.reference ? await clients.resolve(current, command.payer.reference) : null
      const attachment = command.evidence.attachmentId
        ? fileReview(await requireFinanceDraftFile(deps.prisma, current, command.evidence.attachmentId)) : null
      const reviewed = FinanceNativeSettlementReviewSchema.parse({ debtor: partyReview(debtor),
        payer: payer ? partyReview(payer) : null, attachment })
      await access.recheckDelivery(deps.prisma)
      return new PreparedSettlementSources(deps.prisma, actor, inputHash, reviewed,
        payer ? [debtor, payer] : [debtor], canonicalFinanceCrmEndpoint(deps.deepCrm.mcpUrl), expiresAt)
    } catch (error) { await access.recheckDelivery(deps.prisma); return sourceFailure(error) }
  }
  review(): FinanceNativeSettlementReview { return structuredClone(this.#review) }
  matches(db: PrismaClient, actor: AuthorizedActionContext, inputHash: string): boolean {
    return this.#db === db && this.#actor === actor && this.#inputHash === inputHash
  }
  async fence(context: FinanceNativeTransaction): Promise<void> {
    if (Date.now() >= this.#expiresAt) return refuseSettlement('source_changed')
    try {
      await fenceFinanceDraftReferences(context.tx, this.#endpoint, this.#resolutions)
      if (this.#review.attachment) {
        const expected = this.#review.attachment
        // Lock bytes/holder metadata before re-reading the original canonical file ACL.
        await context.tx.$queryRaw(Prisma.sql`SELECT id FROM attachments
          WHERE id = ${expected.attachmentId}::uuid AND organization_id = ${context.organizationId}::uuid FOR SHARE`)
        const current = fileReview(await requireFinanceDraftFile(this.#db, context.actor,
          expected.attachmentId, expected.source))
        if (financeNativeHash(current) !== financeNativeHash(expected)) return refuseSettlement('source_changed')
      }
      if (Date.now() >= this.#expiresAt) return refuseSettlement('source_changed')
    } catch (error) { return sourceFailure(error) }
  }
}
export const reviewSettlementSources = async (deps: CrmProfileDeps, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => {
  const command = FinanceNativeSettlementRecordSchema.parse(input)
  return (await PreparedSettlementSources.prepare(deps, actor, command, '', runtime)).review()
}

export const reviewSettlementProposalSources = async (deps: CrmProfileDeps, actor: AuthorizedActionContext,
  input: unknown) => {
  const command = FinanceNativeSettlementRecordSchema.parse(input)
  if (command.evidence.attachmentId !== null) return refuseSettlement('source_retention_unavailable')
  return (await PreparedSettlementSources.prepare(deps, actor, command, '', undefined, 'view')).review()
}
