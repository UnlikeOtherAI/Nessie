import type { Prisma, PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, FinanceIssuerConfigurationSchema, FinanceNativeReceiptSchema,
  FinanceNativeSeriesCreateSchema, type FinanceIssuerReference } from '@nessie/schemas'
import { FinanceNativeIssuerProposalReviewSchema, FinanceNativeIssuerSetupSchema,
  FinanceNativeSeriesProposalReviewSchema } from '@nessie/schemas/finance-native-operations'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { refuseFinanceNativeCore } from '../finance-native-core/errors.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries, reviewFinanceNativeIssuerSetup,
  reviewFinanceNativeSeriesSetup } from '../finance-native-core/issuer.js'
import { lockFinanceNativeLedger, lockFinanceNativeTeamSetup } from '../finance-native-core/transaction.js'
import {
  FinanceEntityError,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'
import { createFinanceProposalService } from '../finance-proposals.js'

export const issuerProposalView = { resourceType: 'finance_issuer', action: 'view' } as const

const normalizeIssuer = (ref: FinanceIssuerReference) => ({ ...ref, organizationId: ref.organizationId.toLowerCase(),
  teamId: ref.teamId.toLowerCase(), issuerId: ref.issuerId.toLowerCase() })
const normalizeCommand = <T extends { key: string; ledgerId: string }>(command: T): T =>
  ({ ...command, key: command.key.toLowerCase(), ledgerId: command.ledgerId.toLowerCase() })

async function resolveProposalEntityKey(
  tx: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  entityRef?: FinanceEntityRef,
): Promise<string> {
  try {
    const resolved = await resolveFinanceEntityKey(tx, scope, entityRef?.entityId ?? entityRef?.entityKey)
    return resolved.entityKey
  } catch (error) {
    if (error instanceof FinanceEntityError) return refuseFinanceNativeCore('scope_not_found')
    throw error
  }
}

async function resolveLedgerEntityRef(
  db: PrismaClient,
  scope: { organizationId: string; teamId: string },
  ledgerId: string,
  entityRef?: FinanceEntityRef,
): Promise<FinanceEntityRef | undefined> {
  if (entityRef?.entityId || entityRef?.entityKey) return entityRef
  const existing = await db.financeNativeLedger.findFirst({
    where: { ...scope, id: ledgerId },
    select: { entityId: true, entityKey: true },
  })
  if (!existing) return undefined
  return {
    ...(existing.entityId ? { entityId: existing.entityId } : {}),
    entityKey: existing.entityKey,
  }
}

export const createIssuerConfigurationProposals = (entityRef?: FinanceEntityRef) => createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeNativeConfigureIssuer,
  reason: 'A connected program prepared changes to the issuing business details.',
  command: FinanceNativeIssuerSetupSchema, review: FinanceNativeIssuerProposalReviewSchema,
  receipt: FinanceNativeReceiptSchema, view: issuerProposalView,
  // The first setup names a ledger that does not exist yet, so only the kept business says whose it will be.
  followsBook: true,
  normalize: command => ({ ...normalizeCommand(command), configuration: { ...command.configuration,
    reference: normalizeIssuer(command.configuration.reference) } }),
  keyOf: command => command.key,
  readReview: async (tx, { entityKey: filedFor, ...scope }, command) => {
    const { organizationId, teamId } = command.configuration.reference
    if (organizationId !== scope.organizationId || teamId !== scope.teamId)
      return refuseFinanceNativeCore('scope_not_found')
    const byId = !entityRef?.entityId && !entityRef?.entityKey
      ? await tx.financeNativeLedger.findFirst({
          where: { ...scope, id: command.ledgerId },
          select: { id: true, entityKey: true },
        })
      : null
    const entityKey = byId
      ? byId.entityKey
      : await resolveProposalEntityKey(tx, scope, entityRef ?? { entityKey: filedFor })
    const ledger = await tx.financeNativeLedger.findFirst({
      where: { ...scope, entityKey },
      select: { id: true },
    })
    if (!ledger) {
      if (command.expectedConfigurationVersion !== 0) return refuseFinanceNativeCore('stale_issuer')
      return { command, previousVersionHash: null }
    }
    if (ledger.id !== command.ledgerId) return refuseFinanceNativeCore('setup_namespace_conflict')
    const { latest } = await reviewFinanceNativeIssuerSetup({ tx, ...scope, ledgerId: command.ledgerId }, command)
    return { command, previousVersionHash: latest ? financeNativeHash({ configuration: latest.configuration,
      commercialProfile: latest.commercialProfile }) : null }
  },
  lockReview: async (tx, scope, command) => {
    await lockFinanceNativeTeamSetup(tx, scope.organizationId, scope.teamId)
    await lockFinanceNativeLedger(tx, command.ledgerId)
  },
  apply: async (db, actor, _key, command, approval) => {
    const effectiveRef = await resolveLedgerEntityRef(
      db,
      { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! },
      command.ledgerId,
      entityRef,
    )
    return configureFinanceNativeIssuer(db, actor, command, undefined, approval, effectiveRef ?? approval.entity)
  },
})

export const createSeriesCreationProposals = (entityRef?: FinanceEntityRef) => createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeNativeCreateSeries,
  reason: 'A connected program prepared an invoice or credit numbering series.',
  command: FinanceNativeSeriesCreateSchema, review: FinanceNativeSeriesProposalReviewSchema,
  receipt: FinanceNativeReceiptSchema, view: issuerProposalView,
  normalize: command => ({ ...normalizeCommand(command), seriesId: command.seriesId.toLowerCase(),
    issuer: normalizeIssuer(command.issuer) }),
  keyOf: command => command.key,
  readReview: async (tx, scope, command) => {
    const entityKey = entityRef?.entityId || entityRef?.entityKey
      ? await resolveProposalEntityKey(tx, scope, entityRef)
      : undefined
    const ledger = await tx.financeNativeLedger.findFirst({
      where: { ...scope, id: command.ledgerId, ...(entityKey !== undefined ? { entityKey } : {}) },
      select: { id: true },
    })
    if (!ledger) return refuseFinanceNativeCore('scope_not_found')
    const issuer = await reviewFinanceNativeSeriesSetup({ tx, ...scope, ledgerId: ledger.id }, command)
    return { command, issuerConfigurationHash: issuer.configurationHash,
      issuerName: FinanceIssuerConfigurationSchema.parse(issuer.configuration).business.legalName ?? null }
  },
  lockReview: (tx, _scope, command) => lockFinanceNativeLedger(tx, command.ledgerId),
  apply: async (db, actor, _key, command, approval) => {
    const effectiveRef = await resolveLedgerEntityRef(
      db,
      { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! },
      command.ledgerId,
      entityRef,
    )
    return createFinanceNativeSeries(db, actor, command, undefined, approval, effectiveRef)
  },
})

export const issuerConfigurationProposals = createIssuerConfigurationProposals()
export const seriesCreationProposals = createSeriesCreationProposals()
