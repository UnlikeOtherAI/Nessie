import type {
  FinanceComplianceObligation as PrismaObligation,
  FinanceEntity as PrismaEntity,
  FinanceRegisterChangeEvent as PrismaChangeEvent,
  FinanceRegisterMonitor as PrismaMonitor,
} from '@prisma/client'
import {
  ComplianceObligationStatusSchema,
  FinanceComplianceObligationSchema,
  FinanceRegisterChangeEventSchema,
  FinanceRegisterMonitorSchema,
  RegisterSnapshotSchema,
  type FinanceComplianceObligation,
  type FinanceRegisterChangeEvent,
  type FinanceRegisterMonitor,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'
import {
  DEFAULT_REMINDER_DAYS,
  computeDaysRemaining,
  computeNextReminderAt,
  deriveObligationStatus,
  normalizeReminderDays,
  todayIsoInTimezone,
} from '@nessie/team-admin'

export {
  DEFAULT_REMINDER_DAYS,
  computeDaysRemaining,
  computeNextReminderAt,
  deriveObligationStatus,
  normalizeReminderDays,
  todayIsoInTimezone,
}

export type ComplianceScope = {
  organizationId: string
  teamId: string
}

export type ComplianceErrorCode =
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'adapter_unavailable'
  | 'fetch_failed'

export class FinanceComplianceError extends Error {
  constructor(
    public readonly code: ComplianceErrorCode,
    message?: string,
  ) {
    super(message ?? `finance_compliance_${code}`)
  }
}

export const toIsoDateString = (date: Date, timeZone?: string | null): string =>
  todayIsoInTimezone(date, timeZone)

export function parseSnapshot(raw: unknown): RegisterSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const parsed = RegisterSnapshotSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export function serializeObligation(
  row: PrismaObligation & {
    entity: Pick<PrismaEntity, 'name' | 'countryCode' | 'currency'> & { reportingTimezone?: string }
  },
  asOfDateIso: string,
): FinanceComplianceObligation {
  const status = deriveObligationStatus(row.status, row.dueDate, asOfDateIso)
  return FinanceComplianceObligationSchema.parse({
    id: row.id,
    organizationId: row.organizationId,
    teamId: row.teamId,
    entityId: row.entityId,
    entityName: row.entity.name,
    countryCode: row.entity.countryCode,
    currency: row.entity.currency,
    obligationCode: row.obligationCode,
    periodKey: row.periodKey,
    title: row.title,
    category: row.category,
    exportFormat: row.exportFormat,
    exportDialect: row.exportDialect,
    authority: row.authority,
    cadence: row.cadence,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    statutoryDueDate: row.statutoryDueDate,
    dueDate: row.dueDate,
    daysRemaining: computeDaysRemaining(row.dueDate, asOfDateIso),
    adjustedBy: row.adjustedBy,
    adjustmentReason: row.adjustmentReason,
    reminderDaysBefore: normalizeReminderDays(row.reminderDaysBefore),
    nextReminderAt: row.nextReminderAt ? row.nextReminderAt.toISOString() : null,
    lastRemindedAt: row.lastRemindedAt ? row.lastRemindedAt.toISOString() : null,
    status: ComplianceObligationStatusSchema.parse(status),
    submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
    submissionReference: row.submissionReference,
    notes: row.notes,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

export function serializeMonitor(
  row: PrismaMonitor & { entity: Pick<PrismaEntity, 'name' | 'countryCode'> },
): FinanceRegisterMonitor {
  return FinanceRegisterMonitorSchema.parse({
    id: row.id,
    organizationId: row.organizationId,
    teamId: row.teamId,
    entityId: row.entityId,
    entityName: row.entity.name,
    countryCode: row.countryCode,
    registerCode: row.registerCode,
    registerName: row.registerName,
    externalCompanyId: row.externalCompanyId,
    monitorMode: row.monitorMode,
    portalUrl: row.portalUrl,
    pollIntervalHours: row.pollIntervalHours,
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    lastChangedAt: row.lastChangedAt ? row.lastChangedAt.toISOString() : null,
    lastStatus: row.lastStatus,
    lastError: row.lastError,
    lastSnapshot: parseSnapshot(row.lastSnapshotJson),
    observedSnapshot: parseSnapshot(row.observedSnapshotJson),
    configVersion: row.configVersion,
    nextCheckAt: row.nextCheckAt ? row.nextCheckAt.toISOString() : null,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

export function serializeChangeEvent(
  row: PrismaChangeEvent & { entity: Pick<PrismaEntity, 'name' | 'countryCode'> },
): FinanceRegisterChangeEvent {
  return FinanceRegisterChangeEventSchema.parse({
    id: row.id,
    monitorId: row.monitorId,
    entityId: row.entityId,
    entityName: row.entity.name,
    countryCode: row.entity.countryCode,
    registerCode: row.registerCode,
    detectedAt: row.detectedAt.toISOString(),
    publishedDate: row.publishedDate,
    changeType: row.changeType,
    summary: row.summary,
    diffs: Array.isArray(row.diffJson) ? row.diffJson : [],
    appliedToEntity: row.appliedToEntity,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
  })
}
