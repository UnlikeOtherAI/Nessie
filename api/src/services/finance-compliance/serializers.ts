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
  type ComplianceObligationStatus,
  type FinanceComplianceObligation,
  type FinanceRegisterChangeEvent,
  type FinanceRegisterMonitor,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'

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

export const DEFAULT_REMINDER_DAYS = [30, 14, 7, 3, 1] as const
const MS_PER_DAY = 86_400_000

export const toIsoDateString = (date: Date): string => date.toISOString().slice(0, 10)

function parseIsoUtcMs(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) {
    throw new FinanceComplianceError('invalid', `invalid_iso_date:${isoDate}`)
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

export function computeDaysRemaining(dueDateIso: string, asOfDateIso: string): number {
  return Math.round((parseIsoUtcMs(dueDateIso) - parseIsoUtcMs(asOfDateIso)) / MS_PER_DAY)
}

export function deriveObligationStatus(
  storedStatus: string,
  dueDateIso: string,
  asOfDateIso: string,
): ComplianceObligationStatus {
  if (storedStatus === 'submitted' || storedStatus === 'dismissed') {
    return storedStatus
  }
  const daysRemaining = computeDaysRemaining(dueDateIso, asOfDateIso)
  if (daysRemaining < 0) return 'overdue'
  if (daysRemaining <= 30) return 'due_soon'
  return 'upcoming'
}

export function normalizeReminderDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_REMINDER_DAYS]
  const unique = new Set<number>()
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 365) {
      unique.add(item)
    }
  }
  return Array.from(unique).sort((a, b) => b - a)
}

export function computeNextReminderAt(
  dueDateIso: string,
  reminderDaysBefore: readonly number[],
  now: Date,
): Date | null {
  const dueMs = parseIsoUtcMs(dueDateIso)
  const todayMs = parseIsoUtcMs(toIsoDateString(now))
  const candidates = reminderDaysBefore
    .filter(days => Number.isInteger(days) && days >= 0 && days <= 365)
    .map(days => dueMs - days * MS_PER_DAY)
    .filter(dayMs => dayMs >= todayMs)
    .sort((a, b) => a - b)
  return candidates.length === 0 ? null : new Date(candidates[0]! + 9 * 3_600_000)
}

export function parseSnapshot(raw: unknown): RegisterSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const parsed = RegisterSnapshotSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export function serializeObligation(
  row: PrismaObligation & { entity: Pick<PrismaEntity, 'name' | 'countryCode' | 'currency'> },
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
