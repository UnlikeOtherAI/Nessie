import type { Prisma, PrismaClient, FinanceNativeSeries } from '@prisma/client'
import { FinanceIssuerConfigurationSchema, FinanceNativeSeriesCreateSchema, FinanceNativeSeriesSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeIssuerQuerySchema, FinanceNativeIssuerSetupSchema, FinanceNativeIssuerStateSchema,
  FinanceNativeSeriesQuerySchema } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { withFinanceNativeRead, type FinanceNativeRuntime } from '../finance-native-access.js'
import { financeNativeHash } from './commitment.js'
import { refuseFinanceNativeCore as refuse } from './errors.js'
import { executeFinanceNativeMutation, type FinanceNativeTransaction } from './transaction.js'

const seriesValue = (row: FinanceNativeSeries) =>
  FinanceNativeSeriesSchema.parse({ id: row.id, ledgerId: row.ledgerId, issuerId: row.issuerId,
    kind: row.kind, prefix: row.prefix, firstNumber: row.firstNumber.toString(), nextNumber: row.nextNumber.toString(),
    numberingPolicy: row.numberingPolicy })
const selectedIssuer = (context: Pick<FinanceNativeTransaction, 'organizationId' | 'teamId'>,
  reference: { organizationId: string; teamId: string }) => {
  if (reference.organizationId !== context.organizationId || reference.teamId !== context.teamId)
    refuse('scope_not_found')
}
export const requireFinanceNativeIssuerVersion = async (context: Pick<FinanceNativeTransaction,
  'tx' | 'organizationId' | 'teamId' | 'ledgerId'>,
  reference: { organizationId: string; teamId: string; issuerId: string; configurationVersion: number }) => {
  selectedIssuer(context, reference)
  const version = await context.tx.financeNativeIssuerVersion.findFirst({
    where: { ledgerId: context.ledgerId, issuerId: reference.issuerId }, orderBy: { version: 'desc' },
  })
  if (!version || version.version !== reference.configurationVersion) return refuse('stale_issuer')
  return version
}

/** Partial setup is intentionally persisted. No configuration state grants issue or chooses tax defaults. */
export const configureFinanceNativeIssuer = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeIssuerSetupSchema, action: 'issuer.configure',
  prepare: async (context, command) => {
    const configuration = FinanceIssuerConfigurationSchema.parse(command.configuration)
    const reference = configuration.reference
    selectedIssuer(context, reference)
    const issuer = await context.tx.financeNativeIssuer.findFirst({ where: { ledgerId: context.ledgerId } })
    if (issuer && issuer.id !== reference.issuerId) return refuse('issuer_mismatch')
    const latest = issuer ? await context.tx.financeNativeIssuerVersion.findFirst({
      where: { ledgerId: context.ledgerId, issuerId: issuer.id }, orderBy: { version: 'desc' },
    }) : null
    if ((latest?.version ?? 0) !== command.expectedConfigurationVersion) return refuse('stale_issuer')
    return { resultId: reference.issuerId, apply: async () => {
      if (!issuer) await context.tx.financeNativeIssuer.create({
        data: { id: reference.issuerId, ledgerId: context.ledgerId },
      })
      const data = { ledgerId: context.ledgerId, issuerId: reference.issuerId,
        version: reference.configurationVersion, configuration: configuration as Prisma.InputJsonValue,
        configurationHash: financeNativeHash(configuration), operationId: context.operationId }
      // SQL NULL records missing profile; no empty object is expanded into inferred commercial facts.
      if (command.commercialProfile === null) await context.tx.financeNativeIssuerVersion.create({ data })
      else await context.tx.financeNativeIssuerVersion.create({ data: { ...data,
        commercialProfile: command.commercialProfile as Prisma.InputJsonValue } })
    } }
  },
}, runtime)

export const createFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeSeriesCreateSchema, action: 'series.create',
  prepare: async (context, command) => {
    await requireFinanceNativeIssuerVersion(context, command.issuer)
    if (await context.tx.financeNativeSeries.findFirst({ where: { ledgerId: context.ledgerId,
      OR: [{ id: command.seriesId }, { issuerId: command.issuer.issuerId, prefix: command.prefix }] },
    select: { id: true } })) return refuse('series_conflict')
    if (financeNativeHash(command.numberingPolicy) !== financeNativeHash(FINANCE_NATIVE_NUMBERING_POLICY))
      return refuse('unsupported_numbering')
    return { resultId: command.seriesId, apply: async () => {
      await context.tx.financeNativeSeries.create({ data: { id: command.seriesId, ledgerId: context.ledgerId,
        issuerId: command.issuer.issuerId, kind: command.kind, prefix: command.prefix,
        firstNumber: BigInt(command.firstNumber), nextNumber: BigInt(command.firstNumber),
        numberingPolicy: command.numberingPolicy as Prisma.InputJsonValue, operationId: context.operationId } })
    } }
  },
}, runtime)

export const readFinanceNativeIssuer = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => {
  const query = FinanceNativeIssuerQuerySchema.parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    const ledger = await db.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
      organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }, select: { id: true } })
    if (!ledger) return refuse('scope_not_found')
    const version = await db.financeNativeIssuerVersion.findFirst({
      where: { ledgerId: ledger.id, ...(query.version ? { version: query.version } : {}),
        ...(query.issuerId ? { issuerId: query.issuerId } : {}) }, orderBy: { version: 'desc' },
    })
    return version ? FinanceNativeIssuerStateSchema.parse({ configuration: version.configuration,
      commercialProfile: version.commercialProfile, configurationHash: version.configurationHash,
      operationId: version.operationId, issueReadiness: 'unavailable' }) : null
  }, runtime, query.version && query.issuerId ? { kind: 'issuer_configuration',
    ledgerId: query.ledgerId, issuerId: query.issuerId, version: query.version } : undefined)
}
export const readFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => {
  const query = FinanceNativeSeriesQuerySchema.parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    const ledger = await db.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
      organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }, select: { id: true } })
    if (!ledger) return refuse('scope_not_found')
    const row = await db.financeNativeSeries.findFirst({ where: { ledgerId: ledger.id, id: query.seriesId } })
    return row ? seriesValue(row) : null
  }, runtime)
}

/** Finite canonical inventory. Exceeding the bound refuses instead of implying a complete truncated list. */
export const listFinanceNativeSeries = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => {
  const query = FinanceNativeIssuerQuerySchema.pick({ ledgerId: true }).parse(input)
  return withFinanceNativeRead(db, actor, 'finance_issuer', async current => {
    if (!await db.financeNativeLedger.findFirst({ where: { id: query.ledgerId,
      organizationId: current.tenant.organizationId, teamId: current.tenant.teamId! }, select: { id: true } }))
      return refuse('scope_not_found')
    const rows = await db.financeNativeSeries.findMany({ where: { ledgerId: query.ledgerId },
      orderBy: { id: 'asc' }, take: 101 })
    if (rows.length > 100) return refuse('transaction_failed')
    return rows.map(seriesValue)
  }, runtime)
}
