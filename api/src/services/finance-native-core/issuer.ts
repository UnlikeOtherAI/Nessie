import type { Prisma, PrismaClient, FinanceNativeSeries } from '@prisma/client'
import { FinanceIssuerConfigurationSchema, FinanceNativeSeriesCreateSchema, FinanceNativeSeriesSchema,
  type AuthorizedActionContext, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeIssuerCommercialProfileSchema, FinanceNativeIssuerQuerySchema,
  FinanceNativeIssuerSetupSchema, FinanceNativeIssuerStateSchema,
  FinanceNativeSeriesQuerySchema, type FinanceNativeIssuerSetup } from '@nessie/schemas/finance-native-operations'
import type { z } from 'zod'
import { FINANCE_NATIVE_ALL_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { withFinanceNativeRead, type FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeHash } from './commitment.js'
import { refuseFinanceNativeCore as refuse } from './errors.js'
import { executeFinanceNativeMutation, type FinanceNativeTransaction } from './transaction.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import {
  FinanceEntityError,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'

type IssuerContext = Pick<FinanceNativeTransaction, 'tx' | 'organizationId' | 'teamId' | 'ledgerId'>

const seriesValue = (row: FinanceNativeSeries) =>
  FinanceNativeSeriesSchema.parse({ id: row.id, ledgerId: row.ledgerId, issuerId: row.issuerId,
    kind: row.kind, prefix: row.prefix, firstNumber: row.firstNumber.toString(), nextNumber: row.nextNumber.toString(),
    numberingPolicy: row.numberingPolicy })
const selectedIssuer = (context: Pick<FinanceNativeTransaction, 'organizationId' | 'teamId'>,
  reference: { organizationId: string; teamId: string }) => {
  if (reference.organizationId !== context.organizationId || reference.teamId !== context.teamId)
    refuse('scope_not_found')
}
export const requireFinanceNativeIssuerVersion = async (context: IssuerContext,
  reference: { organizationId: string; teamId: string; issuerId: string; configurationVersion: number }) => {
  selectedIssuer(context, reference)
  const version = await context.tx.financeNativeIssuerVersion.findFirst({
    where: { ledgerId: context.ledgerId, issuerId: reference.issuerId }, orderBy: { version: 'desc' },
  })
  if (!version || version.version !== reference.configurationVersion) return refuse('stale_issuer')
  return version
}

export async function reviewFinanceNativeIssuerSetup(context: IssuerContext, command: FinanceNativeIssuerSetup) {
  const configuration = FinanceIssuerConfigurationSchema.parse(command.configuration)
  const reference = configuration.reference
  selectedIssuer(context, reference)
  const ledger = await context.tx.financeNativeLedger.findFirst({
    where: { id: context.ledgerId, organizationId: context.organizationId, teamId: context.teamId },
    include: { entity: { select: { id: true, countryCode: true, currency: true } } },
  })
  if (ledger?.entity) {
    if (configuration.issuingCountryCode && configuration.issuingCountryCode !== ledger.entity.countryCode) {
      return refuse('issuer_mismatch')
    }
    if (configuration.business.postalAddress?.countryCode
      && configuration.business.postalAddress.countryCode !== ledger.entity.countryCode) {
      return refuse('issuer_mismatch')
    }
    if (configuration.defaultCurrencyCode && configuration.defaultCurrencyCode !== ledger.entity.currency) {
      return refuse('issuer_mismatch')
    }
    if (configuration.ruleset) {
      const matched = FINANCE_NATIVE_ALL_ISSUER_RULESETS.find(
        rule => rule.reference.id === configuration.ruleset?.id
          && rule.reference.version === configuration.ruleset?.version,
      )
      if (matched && matched.issuingCountryCode !== ledger.entity.countryCode) {
        return refuse('issuer_mismatch')
      }
    }
  }
  const issuer = await context.tx.financeNativeIssuer.findFirst({ where: { ledgerId: context.ledgerId } })
  if (issuer && issuer.id !== reference.issuerId) return refuse('issuer_mismatch')
  const latest = issuer ? await context.tx.financeNativeIssuerVersion.findFirst({
    where: { ledgerId: context.ledgerId, issuerId: issuer.id }, orderBy: { version: 'desc' },
  }) : null
  if ((latest?.version ?? 0) !== command.expectedConfigurationVersion) return refuse('stale_issuer')
  // HMRC VAT Valuation Tertiary Legislation §1(b) prohibits switching away from adopted HMRC period rates
  // without prior HMRC agreement; refuse unilateral replacement or clearing of hmrc_period at the write boundary.
  const latestProfile = latest?.commercialProfile
    ? FinanceNativeIssuerCommercialProfileSchema.safeParse(latest.commercialProfile)
    : null
  if (latestProfile?.success && latestProfile.data.ukVatFxMethod === 'hmrc_period'
    && command.commercialProfile?.ukVatFxMethod !== 'hmrc_period') {
    return refuse('rules_refused')
  }
  return { configuration, issuer, latest }
}

export async function reviewFinanceNativeSeriesSetup(context: IssuerContext,
  command: z.infer<typeof FinanceNativeSeriesCreateSchema>) {
  const issuer = await requireFinanceNativeIssuerVersion(context, command.issuer)
  if (await context.tx.financeNativeSeries.findFirst({ where: { ledgerId: context.ledgerId,
    OR: [{ id: command.seriesId }, { issuerId: command.issuer.issuerId, prefix: command.prefix }] },
  select: { id: true } })) return refuse('series_conflict')
  if (financeNativeHash(command.numberingPolicy) !== financeNativeHash(FINANCE_NATIVE_NUMBERING_POLICY))
    return refuse('unsupported_numbering')
  // Bulgaria VAT Act Art. 114(1) & PPZDDS Art. 78 mandate a single common ascending 10-digit numeric
  // sequence (0000000001-9999999999) across invoices and debit/credit notices; the DB trigger assigns
  // the issuer-wide common counter while prefix remains a numeric-only series discriminator.
  const parsedConfig = FinanceIssuerConfigurationSchema.safeParse(issuer.configuration)
  if (parsedConfig.success && parsedConfig.data.issuingCountryCode === 'BG') {
    if (!/^[0-9]{0,9}$/.test(command.prefix)) {
      return refuse('unsupported_numbering')
    }
    const first = BigInt(command.firstNumber)
    if (first < 1n || first > 9_999_999_999n) {
      return refuse('unsupported_numbering')
    }
  }
  return issuer
}

const resolveOptionalLedgerEntityKey = async (
  db: PrismaClient,
  scope: { organizationId: string; teamId: string },
  entityRef?: FinanceEntityRef,
): Promise<string | undefined> => {
  if (!entityRef?.entityId && !entityRef?.entityKey) return undefined
  try {
    const resolved = await resolveFinanceEntityKey(db, scope, entityRef.entityId ?? entityRef.entityKey)
    return resolved.entityKey
  } catch (error) {
    if (error instanceof FinanceEntityError) return refuse('scope_not_found')
    throw error
  }
}

/** Partial setup is intentionally persisted. No configuration state grants issue or chooses tax defaults. */
export const configureFinanceNativeIssuer = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>,
  entityRef?: FinanceEntityRef) =>
  executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeIssuerSetupSchema, action: 'issuer.configure',
  prepare: async (context, command) => {
    const { configuration, issuer } = await reviewFinanceNativeIssuerSetup(context, command)
    const logo = command.appearance?.logo ?? null
    if (logo) {
      const ledgerRow = await context.tx.financeNativeLedger.findFirst({
        where: { id: context.ledgerId, organizationId: context.organizationId, teamId: context.teamId },
        select: { entityKey: true },
      })
      if (!ledgerRow) return refuse('scope_not_found')
      const logoRecord = await context.tx.financeInvoiceLogo.findFirst({
        where: {
          attachmentId: logo.attachmentId,
          organizationId: context.organizationId,
          teamId: context.teamId,
          entityKey: ledgerRow.entityKey,
        },
        include: {
          attachment: {
            select: { id: true, mime: true, sizeBytes: true, contentDigest: true, removedAt: true },
          },
        },
      })
      const attachment = logoRecord?.attachment
      if (
        !logoRecord
        || !attachment
        || attachment.removedAt
        || logoRecord.sha256 !== logo.sha256
        || logoRecord.mimeType !== logo.mimeType
        || logoRecord.width !== logo.width
        || logoRecord.height !== logo.height
        || logoRecord.byteLength !== logo.byteLength
        || attachment.mime !== logo.mimeType
        || Number(attachment.sizeBytes) !== logo.byteLength
        || (attachment.contentDigest && attachment.contentDigest !== `sha256:${logo.sha256}`)
      ) {
        return refuse('scope_not_found')
      }
    }
    const reference = configuration.reference
    return { resultId: reference.issuerId, apply: async () => {
      if (!issuer) await context.tx.financeNativeIssuer.create({
        data: { id: reference.issuerId, ledgerId: context.ledgerId },
      })
      const data: Prisma.FinanceNativeIssuerVersionUncheckedCreateInput = {
        ledgerId: context.ledgerId,
        issuerId: reference.issuerId,
        version: reference.configurationVersion,
        configuration: configuration as Prisma.InputJsonValue,
        configurationHash: financeNativeHash(configuration),
        operationId: context.operationId,
        ...(command.commercialProfile !== null
          ? { commercialProfile: command.commercialProfile as Prisma.InputJsonValue }
          : {}),
        ...(command.appearance !== undefined && command.appearance !== null
          ? { appearance: command.appearance as Prisma.InputJsonValue }
          : {}),
      }
      await context.tx.financeNativeIssuerVersion.create({ data })
    } }
  },
}, runtime, approval, entityRef)

export const createFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>,
  entityRef?: FinanceEntityRef) =>
  executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeSeriesCreateSchema, action: 'series.create',
  prepare: async (context, command) => {
    await reviewFinanceNativeSeriesSetup(context, command)
    return { resultId: command.seriesId, apply: async () => {
      await context.tx.financeNativeSeries.create({ data: { id: command.seriesId, ledgerId: context.ledgerId,
        issuerId: command.issuer.issuerId, kind: command.kind, prefix: command.prefix,
        firstNumber: BigInt(command.firstNumber), nextNumber: BigInt(command.firstNumber),
        numberingPolicy: command.numberingPolicy as Prisma.InputJsonValue, operationId: context.operationId } })
    } }
  },
}, runtime, approval, entityRef)

export const readFinanceNativeIssuer = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, entityRef?: FinanceEntityRef) => {
  const query = FinanceNativeIssuerQuerySchema.parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    const scope = { organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }
    const entityKey = await resolveOptionalLedgerEntityKey(db, scope, entityRef)
    const ledger = await db.financeNativeLedger.findFirst({
      where: { id: query.ledgerId, ...scope, ...(entityKey !== undefined ? { entityKey } : {}) },
      select: { id: true },
    })
    if (!ledger) return refuse('scope_not_found')
    const version = await db.financeNativeIssuerVersion.findFirst({
      where: { ledgerId: ledger.id, ...(query.version ? { version: query.version } : {}),
        ...(query.issuerId ? { issuerId: query.issuerId } : {}) }, orderBy: { version: 'desc' },
    })
    return version ? FinanceNativeIssuerStateSchema.parse({
      configuration: version.configuration,
      commercialProfile: version.commercialProfile,
      ...(version.appearance !== null && version.appearance !== undefined ? { appearance: version.appearance } : {}),
      configurationHash: version.configurationHash,
      operationId: version.operationId,
      issueReadiness: 'unavailable',
    }) : null
  }, runtime, query.version && query.issuerId ? { kind: 'issuer_configuration',
    ledgerId: query.ledgerId, issuerId: query.issuerId, version: query.version } : undefined)
}
export const readFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, entityRef?: FinanceEntityRef) => {
  const query = FinanceNativeSeriesQuerySchema.parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    const scope = { organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }
    const entityKey = await resolveOptionalLedgerEntityKey(db, scope, entityRef)
    const ledger = await db.financeNativeLedger.findFirst({
      where: { id: query.ledgerId, ...scope, ...(entityKey !== undefined ? { entityKey } : {}) },
      select: { id: true },
    })
    if (!ledger) return refuse('scope_not_found')
    const row = await db.financeNativeSeries.findFirst({ where: { ledgerId: ledger.id, id: query.seriesId } })
    return row ? seriesValue(row) : null
  }, runtime)
}

/** Finite canonical inventory. Exceeding the bound refuses instead of implying a complete truncated list. */
export const listFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime, entityRef?: FinanceEntityRef) => {
  const query = FinanceNativeIssuerQuerySchema.pick({ ledgerId: true }).parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    const scope = { organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }
    const entityKey = await resolveOptionalLedgerEntityKey(db, scope, entityRef)
    if (!await db.financeNativeLedger.findFirst({
      where: { id: query.ledgerId, ...scope, ...(entityKey !== undefined ? { entityKey } : {}) },
      select: { id: true },
    })) return refuse('scope_not_found')
    const rows = await db.financeNativeSeries.findMany({ where: { ledgerId: query.ledgerId },
      orderBy: { id: 'asc' }, take: 101 })
    if (rows.length > 100) return refuse('transaction_failed')
    return rows.map(seriesValue)
  }, runtime)
}
