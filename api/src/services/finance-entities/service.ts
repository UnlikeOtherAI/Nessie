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

export async function createFinanceEntity(
  db: PrismaClient,
  scope: Scope,
  rawInput: FinanceEntityCreateInput,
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
    const bookKey = existingCount === 0 && !defaultBookTaken ? DEFAULT_FINANCE_ENTITY_KEY : id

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

    if (input.isDefault === true) {
      await tx.financeEntity.updateMany({
        where: { organizationId: scope.organizationId, teamId: scope.teamId, isDefault: true, id: { not: entityId } },
        data: { isDefault: false },
      })
    }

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
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
      },
    })

    return serializeEntity(updated)
  })
}
