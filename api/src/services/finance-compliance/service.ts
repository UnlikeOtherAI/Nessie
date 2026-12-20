import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EuUkCountryCodeSchema, type EuUkCountryCode } from '@nessie/schemas/finance-entities'
import {
  CreateComplianceObligationInputSchema,
  CreateRegisterMonitorInputSchema,
  FinanceComplianceDashboardResponseSchema,
  UpdateComplianceObligationInputSchema,
  type CreateComplianceObligationInput,
  type CreateRegisterMonitorInput,
  type FinanceComplianceDashboardResponse,
  type FinanceComplianceObligation,
  type FinanceRegisterChangeEvent,
  type FinanceRegisterMonitor,
  type UpdateComplianceObligationInput,
} from '@nessie/schemas/finance-compliance'
import {
  buildRegisterPortalUrl,
  generateStatutoryObligationsForYear,
  getCountryComplianceCatalogue,
  getPrimaryNationalRegister,
} from './catalogue.js'
import {
  syncRegisterMonitor,
  type SyncRegisterMonitorDeps,
} from './diff-and-sync.js'
import {
  FinanceComplianceError,
  computeNextReminderAt,
  deriveObligationStatus,
  normalizeReminderDays,
  serializeChangeEvent,
  serializeMonitor,
  serializeObligation,
  toIsoDateString,
  type ComplianceScope,
} from './serializers.js'

const obligationEntitySelect = { entity: { select: { name: true, countryCode: true, currency: true } } }
const monitorEntitySelect = { entity: { select: { name: true, countryCode: true } } }

const isPrismaUniqueError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === 'P2002'

async function requireEntityInScope(prisma: PrismaClient, scope: ComplianceScope, entityId: string) {
  const entity = await prisma.financeEntity.findFirst({
    where: { id: entityId, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (!entity) throw new FinanceComplianceError('not_found', 'finance_entity_not_found')
  return entity
}

export async function getComplianceDashboard(
  prisma: PrismaClient,
  scope: ComplianceScope,
  filters: { entityId?: string; countryCode?: EuUkCountryCode } = {},
  now: Date = new Date(),
): Promise<FinanceComplianceDashboardResponse> {
  if (filters.entityId) {
    await requireEntityInScope(prisma, scope, filters.entityId)
  }
  const asOfDate = toIsoDateString(now)
  const entityFilter = filters.countryCode ? { entity: { countryCode: filters.countryCode } } : {}
  const baseWhere = {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
    ...entityFilter,
  }

  const [obligationRows, monitorRows, changeRows, unacknowledgedChangesCount] = await Promise.all([
    prisma.financeComplianceObligation.findMany({
      where: baseWhere,
      include: obligationEntitySelect,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.financeRegisterMonitor.findMany({
      where: baseWhere,
      include: monitorEntitySelect,
      orderBy: [{ createdAt: 'asc' }],
    }),
    prisma.financeRegisterChangeEvent.findMany({
      where: baseWhere,
      include: monitorEntitySelect,
      orderBy: [{ detectedAt: 'desc' }],
      take: 50,
    }),
    prisma.financeRegisterChangeEvent.count({
      where: { ...baseWhere, acknowledgedAt: null },
    }),
  ])

  const obligations = obligationRows.map(row => serializeObligation(row, asOfDate))
  const monitors = monitorRows.map(serializeMonitor)
  const recentChanges = changeRows.map(serializeChangeEvent)

  let overdueCount = 0
  let dueWithin30DaysCount = 0
  let upcomingCount = 0
  let submittedCount = 0
  for (const ob of obligations) {
    if (ob.status === 'overdue') overdueCount += 1
    else if (ob.status === 'due_soon') dueWithin30DaysCount += 1
    else if (ob.status === 'upcoming') upcomingCount += 1
    else if (ob.status === 'submitted') submittedCount += 1
  }

  return FinanceComplianceDashboardResponseSchema.parse({
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    asOfDate,
    summary: {
      overdueCount,
      dueWithin30DaysCount,
      upcomingCount,
      submittedCount,
      activeMonitorsCount: monitors.filter(m => m.enabled).length,
      unacknowledgedChangesCount,
    },
    obligations,
    monitors,
    recentChanges,
  })
}

export async function seedEntityStatutoryObligations(
  prisma: PrismaClient,
  scope: ComplianceScope,
  entityId: string,
  taxYear = 2026,
  now: Date = new Date(),
): Promise<{
  entityId: string
  taxYear: number
  obligations: FinanceComplianceObligation[]
  monitor: FinanceRegisterMonitor
}> {
  const entity = await requireEntityInScope(prisma, scope, entityId)
  const countryCode = EuUkCountryCodeSchema.parse(entity.countryCode)
  const asOfDate = toIsoDateString(now)
  const seeds = generateStatutoryObligationsForYear({
    countryCode,
    taxYear,
    vatRegistered: entity.vatRegistered,
    entityKind: entity.entityKind,
    fiscalYearStartMonth: entity.fiscalYearStartMonth,
    fiscalYearStartDay: entity.fiscalYearStartDay,
  })

  const obligations: FinanceComplianceObligation[] = []
  for (const seed of seeds) {
    const existing = await prisma.financeComplianceObligation.findUnique({
      where: {
        entityId_obligationCode_periodKey: {
          entityId: entity.id, obligationCode: seed.obligationCode, periodKey: seed.periodKey,
        },
      },
    })
    const meta = {
      title: seed.title, category: seed.category, exportFormat: seed.exportFormat,
      exportDialect: seed.exportDialect, authority: seed.authority, cadence: seed.cadence,
      periodStart: seed.periodStart, periodEnd: seed.periodEnd, statutoryDueDate: seed.statutoryDueDate,
    }
    let saved
    if (existing) {
      const closed = existing.status === 'submitted' || existing.status === 'dismissed'
      const days = normalizeReminderDays(existing.reminderDaysBefore)
      const data = existing.adjustedBy
        ? meta
        : {
            ...meta,
            dueDate: seed.statutoryDueDate,
            nextReminderAt: closed ? null : computeNextReminderAt(seed.statutoryDueDate, days, now),
            status: deriveObligationStatus(existing.status, seed.statutoryDueDate, asOfDate),
          }
      saved = await prisma.financeComplianceObligation.update({
        where: { id: existing.id }, data, include: obligationEntitySelect,
      })
    } else {
      saved = await prisma.financeComplianceObligation.create({
        data: {
          organizationId: scope.organizationId, teamId: scope.teamId, entityId: entity.id,
          obligationCode: seed.obligationCode, periodKey: seed.periodKey, ...meta,
          dueDate: seed.statutoryDueDate,
          reminderDaysBefore: seed.defaultReminderDays as Prisma.InputJsonValue,
          nextReminderAt: computeNextReminderAt(seed.statutoryDueDate, seed.defaultReminderDays, now),
          status: deriveObligationStatus('upcoming', seed.statutoryDueDate, asOfDate),
          source: 'statutory_seed',
        },
        include: obligationEntitySelect,
      })
    }
    obligations.push(serializeObligation(saved, asOfDate))
  }

  const primary = getPrimaryNationalRegister(countryCode)
  const existingMonitor = await prisma.financeRegisterMonitor.findUnique({
    where: { entityId_registerCode: { entityId: entity.id, registerCode: primary.registerCode } },
    include: monitorEntitySelect,
  })
  const regNum = entity.companyRegistrationNumber?.trim()
  const externalCompanyId = regNum || 'pending-registration'
  const monitorRow = existingMonitor
    ?? (await prisma.financeRegisterMonitor.create({
      data: {
        organizationId: scope.organizationId, teamId: scope.teamId, entityId: entity.id,
        registerCode: primary.registerCode, registerName: primary.registerName, countryCode,
        externalCompanyId,
        monitorMode: regNum && primary.supportsAutoApi ? 'auto_api' : 'manual_portal',
        portalUrl: buildRegisterPortalUrl(primary, externalCompanyId),
        pollIntervalHours: 6, enabled: true,
      },
      include: monitorEntitySelect,
    }))

  return { entityId: entity.id, taxYear, obligations, monitor: serializeMonitor(monitorRow) }
}

export async function createComplianceObligation(
  prisma: PrismaClient,
  scope: ComplianceScope,
  rawInput: CreateComplianceObligationInput,
  now: Date = new Date(),
): Promise<FinanceComplianceObligation> {
  const input = CreateComplianceObligationInputSchema.parse(rawInput)
  await requireEntityInScope(prisma, scope, input.entityId)
  const asOfDate = toIsoDateString(now)
  const obligationCode = input.obligationCode ?? `custom_${randomUUID().slice(0, 8)}`
  const statutoryDueDate = input.statutoryDueDate ?? input.dueDate
  try {
    const created = await prisma.financeComplianceObligation.create({
      data: {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        entityId: input.entityId,
        obligationCode,
        periodKey: input.periodKey,
        title: input.title,
        category: input.category,
        exportFormat: input.exportFormat,
        exportDialect: input.exportDialect ?? null,
        authority: input.authority,
        cadence: input.cadence,
        periodStart: input.periodStart ?? null,
        periodEnd: input.periodEnd ?? null,
        statutoryDueDate,
        dueDate: input.dueDate,
        reminderDaysBefore: input.reminderDaysBefore as Prisma.InputJsonValue,
        nextReminderAt: computeNextReminderAt(input.dueDate, input.reminderDaysBefore, now),
        status: deriveObligationStatus('upcoming', input.dueDate, asOfDate),
        notes: input.notes ?? null,
        source: input.source,
      },
      include: obligationEntitySelect,
    })
    return serializeObligation(created, asOfDate)
  } catch (error) {
    if (isPrismaUniqueError(error)) {
      throw new FinanceComplianceError('conflict', 'obligation_already_exists')
    }
    throw error
  }
}

export async function updateComplianceObligation(
  prisma: PrismaClient,
  scope: ComplianceScope,
  obligationId: string,
  rawInput: UpdateComplianceObligationInput,
  now: Date = new Date(),
): Promise<FinanceComplianceObligation> {
  const input = UpdateComplianceObligationInputSchema.parse(rawInput)
  const existing = await prisma.financeComplianceObligation.findFirst({
    where: { id: obligationId, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (!existing) throw new FinanceComplianceError('not_found', 'obligation_not_found')

  const asOfDate = toIsoDateString(now)
  const nextDueDate = input.dueDate ?? existing.dueDate
  const nextReminderDays = input.reminderDaysBefore ?? normalizeReminderDays(existing.reminderDaysBefore)
  const nextStatus = input.status
    ? deriveObligationStatus(input.status, nextDueDate, asOfDate)
    : deriveObligationStatus(existing.status, nextDueDate, asOfDate)
  const isClosed = nextStatus === 'submitted' || nextStatus === 'dismissed'
  const dueDateChanged = input.dueDate !== undefined && input.dueDate !== existing.dueDate

  const nextAdjustedBy = dueDateChanged ? (input.adjustedBy ?? 'manual') : input.adjustedBy
  const reminderPatch = input.reminderDaysBefore !== undefined
    ? { reminderDaysBefore: nextReminderDays as Prisma.InputJsonValue }
    : {}
  const updated = await prisma.financeComplianceObligation.update({
    where: { id: existing.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(nextAdjustedBy !== undefined ? { adjustedBy: nextAdjustedBy } : {}),
      ...(input.adjustmentReason !== undefined ? { adjustmentReason: input.adjustmentReason } : {}),
      ...reminderPatch,
      nextReminderAt: isClosed ? null : computeNextReminderAt(nextDueDate, nextReminderDays, now),
      status: nextStatus,
      ...(input.status === 'submitted' ? { submittedAt: existing.submittedAt ?? now } : {}),
      ...(input.submissionReference !== undefined ? { submissionReference: input.submissionReference } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
    include: obligationEntitySelect,
  })
  return serializeObligation(updated, asOfDate)
}

export async function upsertRegisterMonitor(
  prisma: PrismaClient,
  scope: ComplianceScope,
  rawInput: CreateRegisterMonitorInput,
): Promise<FinanceRegisterMonitor> {
  const input = CreateRegisterMonitorInputSchema.parse(rawInput)
  const entity = await requireEntityInScope(prisma, scope, input.entityId)
  const countryCode = EuUkCountryCodeSchema.parse(entity.countryCode)
  const catalogue = getCountryComplianceCatalogue(countryCode)
  const spec = input.registerCode
    ? catalogue.registers.find(r => r.registerCode === input.registerCode)
    : getPrimaryNationalRegister(countryCode)
  if (!spec) {
    throw new FinanceComplianceError('invalid', `unknown_register_for_${countryCode}`)
  }
  const cleanId = input.externalCompanyId.trim()
  const monitorMode = input.monitorMode
    ?? (spec.supportsAutoApi && cleanId !== 'pending-registration' ? 'auto_api' : 'manual_portal')
  const portalUrl = buildRegisterPortalUrl(spec, cleanId)

  const row = await prisma.financeRegisterMonitor.upsert({
    where: { entityId_registerCode: { entityId: entity.id, registerCode: spec.registerCode } },
    update: {
      registerName: spec.registerName,
      externalCompanyId: cleanId,
      monitorMode,
      portalUrl,
      pollIntervalHours: input.pollIntervalHours,
      enabled: input.enabled,
    },
    create: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityId: entity.id,
      registerCode: spec.registerCode,
      registerName: spec.registerName,
      countryCode,
      externalCompanyId: cleanId,
      monitorMode,
      portalUrl,
      pollIntervalHours: input.pollIntervalHours,
      enabled: input.enabled,
    },
    include: monitorEntitySelect,
  })
  return serializeMonitor(row)
}

export async function acknowledgeRegisterChangeEvent(
  prisma: PrismaClient,
  scope: ComplianceScope,
  eventId: string,
  now: Date = new Date(),
): Promise<FinanceRegisterChangeEvent> {
  const existing = await prisma.financeRegisterChangeEvent.findFirst({
    where: { id: eventId, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (!existing) throw new FinanceComplianceError('not_found', 'register_change_event_not_found')
  const updated = await prisma.financeRegisterChangeEvent.update({
    where: { id: existing.id },
    data: { acknowledgedAt: existing.acknowledgedAt ?? now },
    include: monitorEntitySelect,
  })
  return serializeChangeEvent(updated)
}

export async function pollDueRegisterMonitors(
  prisma: PrismaClient,
  deps: SyncRegisterMonitorDeps = {},
): Promise<{ checked: number; changed: number; errors: Array<{ monitorId: string; error: string }> }> {
  const now = deps.now ?? new Date()
  const monitors = await prisma.financeRegisterMonitor.findMany({
    where: { enabled: true, monitorMode: 'auto_api' },
  })
  const due = monitors.filter(m => {
    if (!m.lastCheckedAt) return true
    return now.getTime() - m.lastCheckedAt.getTime() >= m.pollIntervalHours * 3_600_000
  })

  let checked = 0
  let changed = 0
  const errors: Array<{ monitorId: string; error: string }> = []
  for (const monitor of due) {
    checked += 1
    try {
      const result = await syncRegisterMonitor(
        prisma,
        { organizationId: monitor.organizationId, teamId: monitor.teamId },
        monitor.id,
        { applyChanges: true },
        { ...deps, now },
      )
      if (result.changeEvent) changed += 1
    } catch (error) {
      errors.push({
        monitorId: monitor.id,
        error: error instanceof Error ? error.message : 'register_poll_failed',
      })
    }
  }
  return { checked, changed, errors }
}
