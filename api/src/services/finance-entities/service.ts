import { randomUUID } from 'node:crypto'
import type { FinanceEntity as PrismaFinanceEntity, PrismaClient } from '@prisma/client'
import {
  FinanceEntityCreateInputSchema,
  FinanceEntityListResponseSchema,
  FinanceEntitySchema,
  FinanceEntityUpdateInputSchema,
  type FinanceEntity,
  type FinanceEntityCreateInput,
  type FinanceEntityListResponse,
  type FinanceEntityUpdateInput,
} from '@nessie/schemas/finance-entities'
import { DEFAULT_FINANCE_ENTITY_KEY, FinanceEntityError } from './scope.js'

type Scope = { organizationId: string; teamId: string }

function serializeEntity(row: PrismaFinanceEntity): FinanceEntity {
  return FinanceEntitySchema.parse({
    id: row.id,
    organizationId: row.organizationId,
    teamId: row.teamId,
    slug: row.slug,
    bookKey: row.bookKey,
    name: row.name,
    legalName: row.legalName,
    entityKind: row.entityKind,
    countryCode: row.countryCode,
    currency: row.currency,
    legalForm: row.legalForm,
    companyRegistrationNumber: row.companyRegistrationNumber,
    taxId: row.taxId,
    vatNumber: row.vatNumber,
    vatRegistered: row.vatRegistered,
    fiscalYearStartMonth: row.fiscalYearStartMonth,
    fiscalYearStartDay: row.fiscalYearStartDay,
    reportingTimezone: row.reportingTimezone,
    isDefault: row.isDefault,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return base || 'entity'
}

export async function listFinanceEntities(
  db: PrismaClient,
  scope: Scope,
  options: { includeArchived?: boolean } = {},
): Promise<FinanceEntityListResponse> {
  const rows = await db.financeEntity.findMany({
    where: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      ...(options.includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  })
  const entities = rows.map(serializeEntity)
  const defaultEntity = entities.find(e => e.isDefault && !e.archivedAt) ?? entities[0] ?? null
  return FinanceEntityListResponseSchema.parse({
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    entities,
    defaultEntityId: defaultEntity?.id ?? null,
  })
}

export async function getFinanceEntity(
  db: PrismaClient,
  scope: Scope,
  entityId: string,
): Promise<FinanceEntity> {
  const row = await db.financeEntity.findFirst({
    where: { id: entityId, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (!row) throw new FinanceEntityError('not_found')
  return serializeEntity(row)
}

export type CreateFinanceEntityOptions = {
  adoptLegacyDefaultBook?: boolean
}

export async function createFinanceEntity(
  db: PrismaClient,
  scope: Scope,
  rawInput: FinanceEntityCreateInput,
  options: CreateFinanceEntityOptions = {},
): Promise<FinanceEntity> {
  const input = FinanceEntityCreateInputSchema.parse(rawInput)
  return db.$transaction(async tx => {
    const existingCount = await tx.financeEntity.count({
      where: { organizationId: scope.organizationId, teamId: scope.teamId },
    })
    const isDefault = input.isDefault ?? existingCount === 0
    if (isDefault && existingCount > 0) {
      await tx.financeEntity.updateMany({
        where: { organizationId: scope.organizationId, teamId: scope.teamId, isDefault: true },
        data: { isDefault: false },
      })
    }
    const id = randomUUID()
    const baseSlug = input.slug ?? slugifyName(input.name)
    const slugConflict = await tx.financeEntity.findUnique({
      where: { organizationId_teamId_slug: { ...scope, slug: baseSlug } },
      select: { id: true },
    })
    if (slugConflict && input.slug) throw new FinanceEntityError('conflict')
    const slug = slugConflict ? `${baseSlug.slice(0, 71)}-${id.slice(0, 8)}` : baseSlug
    const defaultBookTaken = await tx.financeEntity.findUnique({
      where: { organizationId_teamId_bookKey: { ...scope, bookKey: DEFAULT_FINANCE_ENTITY_KEY } },
      select: { id: true },
    })

    let bookKey: string = id
    if (existingCount === 0 && !defaultBookTaken) {
      const [legacyCashBook, legacyGlBook, legacyPayrollBook, legacyNativeLedger] = await Promise.all([
        tx.financeCashBook.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: DEFAULT_FINANCE_ENTITY_KEY } },
          select: { id: true, entityId: true, currency: true },
        }),
        tx.financeGeneralLedgerBook.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: DEFAULT_FINANCE_ENTITY_KEY } },
          select: { id: true, entityId: true, currency: true },
        }),
        tx.payrollBook.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: DEFAULT_FINANCE_ENTITY_KEY } },
          select: { id: true, entityId: true },
        }),
        tx.financeNativeLedger.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: DEFAULT_FINANCE_ENTITY_KEY } },
          select: { id: true, entityId: true },
        }),
      ])
      const requestedCurrency = input.currency.toUpperCase()
      const cashOwnedByOther = legacyCashBook !== null && legacyCashBook.entityId !== null
      const glOwnedByOther = legacyGlBook !== null && legacyGlBook.entityId !== null
      const payrollOwnedByOther = legacyPayrollBook !== null && legacyPayrollBook.entityId !== null
      const nativeOwnedByOther = legacyNativeLedger !== null && legacyNativeLedger.entityId !== null
      const glCurrencyMismatch = legacyGlBook !== null
        && legacyGlBook.currency.toUpperCase() !== requestedCurrency

      const [
        accountCurrencies,
        receiptCurrencies,
        cashEntryCount,
        cashSupplierCount,
        fxRateCount,
        glOperationCount,
        payrollEmployerCount,
        payrollSetupVersionCount,
        payrollEmployeeCount,
        payrollPeriodCount,
        nativeOperationCount,
      ] = await Promise.all([
        legacyCashBook
          ? tx.financeCashAccount.findMany({
              where: { bookId: legacyCashBook.id },
              select: { currency: true },
              distinct: ['currency'],
            })
          : [],
        legacyCashBook
          ? tx.financeCashReceipt.findMany({
              where: { bookId: legacyCashBook.id },
              select: { currency: true },
              distinct: ['currency'],
            })
          : [],
        legacyCashBook ? tx.financeCashEntry.count({ where: { bookId: legacyCashBook.id } }) : 0,
        legacyCashBook ? tx.financeCashSupplier.count({ where: { bookId: legacyCashBook.id } }) : 0,
        legacyCashBook ? tx.financeExchangeRate.count({ where: { bookId: legacyCashBook.id } }) : 0,
        legacyGlBook ? tx.financeGeneralLedgerOperation.count({ where: { bookId: legacyGlBook.id } }) : 0,
        legacyPayrollBook ? tx.payrollEmployer.count({ where: { bookId: legacyPayrollBook.id } }) : 0,
        legacyPayrollBook ? tx.payrollSetupVersion.count({ where: { bookId: legacyPayrollBook.id } }) : 0,
        legacyPayrollBook ? tx.payrollEmployee.count({ where: { bookId: legacyPayrollBook.id } }) : 0,
        legacyPayrollBook ? tx.payrollPeriod.count({ where: { bookId: legacyPayrollBook.id } }) : 0,
        legacyNativeLedger ? tx.financeNativeOperation.count({ where: { ledgerId: legacyNativeLedger.id } }) : 0,
      ])
      const hasActivity = accountCurrencies.length > 0
        || receiptCurrencies.length > 0
        || cashEntryCount > 0
        || cashSupplierCount > 0
        || fxRateCount > 0
        || glOperationCount > 0
        || payrollEmployerCount > 0
        || payrollSetupVersionCount > 0
        || payrollEmployeeCount > 0
        || payrollPeriodCount > 0
        || nativeOperationCount > 0
      const hasBookCurrencyMismatch = legacyCashBook !== null
        && legacyCashBook.currency !== null
        && legacyCashBook.currency.toUpperCase() !== requestedCurrency
      const hasItemCurrencyMismatch = accountCurrencies.some(
        row => row.currency.toUpperCase() !== requestedCurrency,
      ) || receiptCurrencies.some(row => row.currency.toUpperCase() !== requestedCurrency)
      const matchesCurrency = !glCurrencyMismatch && !hasBookCurrencyMismatch && !hasItemCurrencyMismatch
      const canAdoptLegacy = !cashOwnedByOther
        && !glOwnedByOther
        && !payrollOwnedByOther
        && !nativeOwnedByOther
        && matchesCurrency
        && (
          options.adoptLegacyDefaultBook === true
          || (options.adoptLegacyDefaultBook !== false && !hasActivity)
        )
      if (canAdoptLegacy) {
        bookKey = DEFAULT_FINANCE_ENTITY_KEY
      }

      if (bookKey !== DEFAULT_FINANCE_ENTITY_KEY) {
        const candidate = slug.slice(0, 64)
        const [slugBookTaken, cashBookTaken, glBookTaken] = await Promise.all([
          tx.financeEntity.findUnique({
            where: { organizationId_teamId_bookKey: { ...scope, bookKey: candidate } },
            select: { id: true },
          }),
          tx.financeCashBook.findUnique({
            where: { organizationId_teamId_entityKey: { ...scope, entityKey: candidate } },
            select: { id: true },
          }),
          tx.financeGeneralLedgerBook.findUnique({
            where: { organizationId_teamId_entityKey: { ...scope, entityKey: candidate } },
            select: { id: true },
          }),
        ])
        bookKey = candidate !== DEFAULT_FINANCE_ENTITY_KEY && !slugBookTaken && !cashBookTaken && !glBookTaken
          ? candidate
          : id
      }
    }

    const created = await tx.financeEntity.create({
      data: {
        id,
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        slug,
        bookKey,
        name: input.name,
        legalName: input.legalName ?? input.name,
        entityKind: input.entityKind,
        countryCode: input.countryCode,
        currency: input.currency,
        legalForm: input.legalForm ?? null,
        companyRegistrationNumber: input.companyRegistrationNumber ?? null,
        taxId: input.taxId ?? null,
        vatNumber: input.vatNumber ?? null,
        vatRegistered: input.vatRegistered,
        fiscalYearStartMonth: input.fiscalYearStartMonth,
        fiscalYearStartDay: input.fiscalYearStartDay,
        reportingTimezone: input.reportingTimezone,
        isDefault,
      },
    })

    // Provision or attach the entity's dedicated cash book so every entity starts
    // with an isolated cash/receipts/reporting book inside the selected team.
    await tx.financeCashBook.upsert({
      where: { organizationId_teamId_entityKey: { ...scope, entityKey: bookKey } },
      update: { entityId: created.id },
      create: {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        entityKey: bookKey,
        entityId: created.id,
        currency: input.currency,
        reportingTimezone: input.reportingTimezone,
        financialYearMonth: input.fiscalYearStartMonth,
        financialYearDay: input.fiscalYearStartDay,
      },
    })

    return serializeEntity(created)
  })
}

export async function updateFinanceEntity(
  db: PrismaClient,
  scope: Scope,
  entityId: string,
  rawInput: FinanceEntityUpdateInput,
): Promise<FinanceEntity> {
  const input = FinanceEntityUpdateInputSchema.parse(rawInput)
  return db.$transaction(async tx => {
    const existing = await tx.financeEntity.findFirst({
      where: { id: entityId, organizationId: scope.organizationId, teamId: scope.teamId },
    })
    if (!existing) throw new FinanceEntityError('not_found')

    if (input.isDefault === true && existing.archivedAt !== null && input.archived !== false) {
      throw new FinanceEntityError('invalid')
    }

    if (input.currency !== undefined && input.currency.toUpperCase() !== existing.currency.toUpperCase()) {
      const [cashBook, glBook] = await Promise.all([
        tx.financeCashBook.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: existing.bookKey } },
          select: { id: true },
        }),
        tx.financeGeneralLedgerBook.findUnique({
          where: { organizationId_teamId_entityKey: { ...scope, entityKey: existing.bookKey } },
          select: { id: true },
        }),
      ])
      const [cashAccounts, cashEntries, cashReceipts, glOperations] = await Promise.all([
        cashBook ? tx.financeCashAccount.count({ where: { bookId: cashBook.id } }) : 0,
        cashBook ? tx.financeCashEntry.count({ where: { bookId: cashBook.id } }) : 0,
        cashBook ? tx.financeCashReceipt.count({ where: { bookId: cashBook.id } }) : 0,
        glBook ? tx.financeGeneralLedgerOperation.count({ where: { bookId: glBook.id } }) : 0,
      ])
      if (cashAccounts > 0 || cashEntries > 0 || cashReceipts > 0 || glOperations > 0) {
        throw new FinanceEntityError('currency_locked')
      }
    }

    const promotingDefault = input.isDefault === true && input.archived !== true
    if (promotingDefault) {
      await tx.financeEntity.updateMany({
        where: { organizationId: scope.organizationId, teamId: scope.teamId, isDefault: true, id: { not: entityId } },
        data: { isDefault: false },
      })
    }

    const nextIsDefault = input.archived === true
      ? false
      : input.isDefault !== undefined
        ? input.isDefault
        : existing.isDefault

    const updated = await tx.financeEntity.update({
      where: { id: entityId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
        ...(input.entityKind !== undefined ? { entityKind: input.entityKind } : {}),
        ...(input.countryCode !== undefined ? { countryCode: input.countryCode } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.legalForm !== undefined ? { legalForm: input.legalForm } : {}),
        ...(input.companyRegistrationNumber !== undefined
          ? { companyRegistrationNumber: input.companyRegistrationNumber }
          : {}),
        ...(input.taxId !== undefined ? { taxId: input.taxId } : {}),
        ...(input.vatNumber !== undefined ? { vatNumber: input.vatNumber } : {}),
        ...(input.vatRegistered !== undefined ? { vatRegistered: input.vatRegistered } : {}),
        ...(input.fiscalYearStartMonth !== undefined ? { fiscalYearStartMonth: input.fiscalYearStartMonth } : {}),
        ...(input.fiscalYearStartDay !== undefined ? { fiscalYearStartDay: input.fiscalYearStartDay } : {}),
        ...(input.reportingTimezone !== undefined ? { reportingTimezone: input.reportingTimezone } : {}),
        isDefault: nextIsDefault,
        ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
      },
    })

    if (input.archived === true) {
      await tx.financeRegisterMonitor.updateMany({
        where: { organizationId: scope.organizationId, teamId: scope.teamId, entityId },
        data: {
          enabled: false,
          configVersion: { increment: 1 },
          nextCheckAt: null,
        },
      })
      const activeDefault = await tx.financeEntity.findFirst({
        where: {
          organizationId: scope.organizationId,
          teamId: scope.teamId,
          archivedAt: null,
          isDefault: true,
        },
        select: { id: true },
      })
      if (!activeDefault) {
        const oldestActive = await tx.financeEntity.findFirst({
          where: {
            organizationId: scope.organizationId,
            teamId: scope.teamId,
            archivedAt: null,
            id: { not: entityId },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        })
        if (oldestActive) {
          await tx.financeEntity.update({
            where: { id: oldestActive.id },
            data: { isDefault: true },
          })
        }
      }
    }

    const bookSync: {
      currency?: string
      reportingTimezone?: string
      financialYearMonth?: number
      financialYearDay?: number
      preferencesRevision?: { increment: number }
    } = {}
    if (input.currency !== undefined) bookSync.currency = input.currency
    if (input.reportingTimezone !== undefined) bookSync.reportingTimezone = input.reportingTimezone
    if (input.fiscalYearStartMonth !== undefined) bookSync.financialYearMonth = input.fiscalYearStartMonth
    if (input.fiscalYearStartDay !== undefined) bookSync.financialYearDay = input.fiscalYearStartDay
    if (Object.keys(bookSync).length > 0) {
      bookSync.preferencesRevision = { increment: 1 }
      await tx.financeCashBook.updateMany({
        where: { organizationId: scope.organizationId, teamId: scope.teamId, entityKey: existing.bookKey },
        data: bookSync,
      })
    }

    return serializeEntity(updated)
  })
}
