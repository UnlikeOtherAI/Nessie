import type { FinanceEntity as PrismaEntity, Prisma, PrismaClient } from '@prisma/client'
import { EuUkCountryCodeSchema } from '@nessie/schemas/finance-entities'
import {
  CheckRegisterMonitorInputSchema,
  RegisterSnapshotSchema,
  type CheckRegisterMonitorInput,
  type FinanceComplianceObligation,
  type FinanceRegisterChangeEvent,
  type FinanceRegisterMonitor,
  type RegisterDiffEntry,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'
import {
  DEFAULT_REMINDER_DAYS,
  computeDaysRemaining,
  computeNextReminderAt,
  createDefaultRegisterAdapterRegistry,
  deriveObligationStatus,
  diffRegisterSnapshots,
  mergeRegisterSnapshots,
  normalizeReminderDays,
  resolveRegisterObligationSpec,
  todayIsoInTimezone,
  type NationalRegisterAdapterRegistry,
  type RegisterFetchFn,
} from '@nessie/team-admin'
import { getCountryComplianceCatalogue } from './catalogue.js'
import {
  FinanceComplianceError,
  parseSnapshot,
  serializeChangeEvent,
  serializeMonitor,
  serializeObligation,
  type ComplianceScope,
} from './serializers.js'

export { computeDaysRemaining, computeNextReminderAt, deriveObligationStatus, diffRegisterSnapshots }

export interface SyncRegisterMonitorDeps {
  registry?: NationalRegisterAdapterRegistry
  fetchFn?: RegisterFetchFn
  apiKey?: string
  now?: Date
}

export interface SyncRegisterMonitorResult {
  monitor: FinanceRegisterMonitor
  changeEvent: FinanceRegisterChangeEvent | null
  updatedObligations: FinanceComplianceObligation[]
}

const obligationEntitySelect = {
  entity: { select: { name: true, countryCode: true, currency: true, reportingTimezone: true } },
}
const monitorEntitySelect = { entity: { select: { name: true, countryCode: true } } }

function buildMonitorCasWhere(monitorId: string, capturedConfigVersion: number, capturedLastCheckedAt: Date | null) {
  return {
    id: monitorId,
    configVersion: capturedConfigVersion,
    OR: [
      { lastCheckedAt: null },
      ...(capturedLastCheckedAt ? [{ lastCheckedAt: { lte: capturedLastCheckedAt } }] : []),
    ],
  }
}

const CLOSED_OBLIGATION_STATUSES = ['submitted', 'paid', 'waived', 'dismissed'] as const
const CLOSED_OBLIGATION_STATUS_SET: ReadonlySet<string> = new Set(CLOSED_OBLIGATION_STATUSES)

const pad2 = (n: number): string => String(n).padStart(2, '0')
const lastDayOfMonth = (year: number, month1: number): number =>
  new Date(Date.UTC(year, month1, 0)).getUTCDate()

function computeFiscalPeriodBounds(
  taxYear: number,
  startMonth: number,
  startDay: number,
): { periodStart: string; periodEnd: string } {
  const m = Math.min(12, Math.max(1, startMonth))
  const d = Math.min(lastDayOfMonth(taxYear, m), Math.max(1, startDay))
  const periodStart = `${taxYear}-${pad2(m)}-${pad2(d)}`
  const nextD = Math.min(lastDayOfMonth(taxYear + 1, m), d)
  const endDt = new Date(Date.UTC(taxYear + 1, m - 1, nextD))
  endDt.setUTCDate(endDt.getUTCDate() - 1)
  const periodEnd = `${endDt.getUTCFullYear()}-${pad2(endDt.getUTCMonth() + 1)}-${pad2(endDt.getUTCDate())}`
  return { periodStart, periodEnd }
}

function derivePeriodEndingBefore(
  dueDate: string,
  fiscalYearStartMonth?: number | null,
  fiscalYearStartDay?: number | null,
): { periodKey: string; periodStart: string; periodEnd: string } {
  const startMonth = fiscalYearStartMonth ?? 1
  const startDay = fiscalYearStartDay ?? 1
  const dueYear = Number(dueDate.slice(0, 4))
  for (let year = dueYear; year >= dueYear - 3; year -= 1) {
    const bounds = computeFiscalPeriodBounds(year, startMonth, startDay)
    if (bounds.periodEnd < dueDate) {
      return { periodKey: String(year), ...bounds }
    }
  }
  const fallbackYear = dueYear - 1
  return { periodKey: String(fallbackYear), ...computeFiscalPeriodBounds(fallbackYear, startMonth, startDay) }
}

async function applyRegisterDueDate(
  tx: Prisma.TransactionClient,
  scope: ComplianceScope,
  entity: PrismaEntity,
  spec: { obligationCode: string; title: string; category: string; authority: string },
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<FinanceComplianceObligation | null> {
  const derived = derivePeriodEndingBefore(dueDate, entity.fiscalYearStartMonth, entity.fiscalYearStartDay)
  const openPeriodMatch = await tx.financeComplianceObligation.findFirst({
    where: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityId: entity.id,
      obligationCode: spec.obligationCode,
      status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
      periodEnd: { not: null, lt: dueDate },
    },
    orderBy: [{ periodEnd: 'desc' }, { dueDate: 'desc' }],
  })

  let targetId: string | null = null
  let targetPeriodKey = derived.periodKey
  let targetReminderDays: number[] = [...DEFAULT_REMINDER_DAYS]
  let targetStatus = 'upcoming'

  if (openPeriodMatch && (!openPeriodMatch.periodEnd || openPeriodMatch.periodEnd < dueDate)) {
    targetId = openPeriodMatch.id
    targetReminderDays = normalizeReminderDays(openPeriodMatch.reminderDaysBefore)
    targetStatus = openPeriodMatch.status
  } else {
    const exact = await tx.financeComplianceObligation.findUnique({
      where: {
        entityId_obligationCode_periodKey: {
          entityId: entity.id,
          obligationCode: spec.obligationCode,
          periodKey: derived.periodKey,
        },
      },
    })
    if (exact) {
      if (!CLOSED_OBLIGATION_STATUS_SET.has(exact.status)) {
        if (exact.periodEnd && exact.periodEnd >= dueDate) return null
        targetId = exact.id
        targetReminderDays = normalizeReminderDays(exact.reminderDaysBefore)
        targetStatus = exact.status
      } else if (exact.dueDate === dueDate) {
        return null
      } else {
        targetPeriodKey = `${derived.periodKey}-register`
        const fallback = await tx.financeComplianceObligation.findUnique({
          where: {
            entityId_obligationCode_periodKey: {
              entityId: entity.id,
              obligationCode: spec.obligationCode,
              periodKey: targetPeriodKey,
            },
          },
        })
        if (fallback && CLOSED_OBLIGATION_STATUS_SET.has(fallback.status)) return null
        if (fallback) {
          if (fallback.periodEnd && fallback.periodEnd >= dueDate) return null
          targetId = fallback.id
          targetReminderDays = normalizeReminderDays(fallback.reminderDaysBefore)
          targetStatus = fallback.status
        }
      }
    }
  }

  const nextReminderAt = computeNextReminderAt(dueDate, targetReminderDays, now, entity.reportingTimezone)
  const status = deriveObligationStatus(targetStatus, dueDate, todayIso)
  const syncPatch = {
    dueDate,
    statutoryDueDate: dueDate,
    adjustedBy: 'register_sync',
    adjustmentReason: 'Updated from national register sync',
    source: 'national_register',
    nextReminderAt,
    status,
  }
  if (targetId) {
    const updated = await tx.financeComplianceObligation.updateMany({
      where: {
        id: targetId,
        status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
        OR: [{ periodEnd: null }, { periodEnd: { lt: dueDate } }],
      },
      data: syncPatch,
    })
    if (updated.count === 0) return null
    const saved = await tx.financeComplianceObligation.findUnique({
      where: { id: targetId },
      include: obligationEntitySelect,
    })
    return saved ? serializeObligation(saved, todayIso) : null
  }
  const saved = await tx.financeComplianceObligation.create({
    data: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityId: entity.id,
      obligationCode: spec.obligationCode,
      periodKey: targetPeriodKey,
      periodStart: derived.periodStart,
      periodEnd: derived.periodEnd,
      title: spec.title,
      category: spec.category,
      exportFormat: 'portal',
      authority: spec.authority,
      cadence: 'annual',
      reminderDaysBefore: targetReminderDays as Prisma.InputJsonValue,
      ...syncPatch,
      adjustmentReason: 'Synced from national register',
    },
    include: obligationEntitySelect,
  })
  return serializeObligation(saved, todayIso)
}

async function applySnapshotChanges(
  tx: Prisma.TransactionClient,
  scope: ComplianceScope,
  monitor: { entityId: string; entity: PrismaEntity; registerName: string },
  diffs: readonly RegisterDiffEntry[],
  snapshot: RegisterSnapshot,
  todayIso: string,
  now: Date,
): Promise<FinanceComplianceObligation[]> {
  const changed = new Set(diffs.map(d => d.field))
  const entityPatch: Prisma.FinanceEntityUpdateInput = {}
  if (changed.has('legalName') && snapshot.legalName) entityPatch.legalName = snapshot.legalName
  if (changed.has('vatNumber') && snapshot.vatNumber !== undefined) entityPatch.vatNumber = snapshot.vatNumber ?? null
  if (changed.has('vatStatus')) {
    if (snapshot.vatStatus === 'registered') entityPatch.vatRegistered = true
    if (snapshot.vatStatus === 'not_registered') entityPatch.vatRegistered = false
  }
  if (Object.keys(entityPatch).length > 0) {
    await tx.financeEntity.update({ where: { id: monitor.entityId }, data: entityPatch })
  }

  const updated: FinanceComplianceObligation[] = []
  const parsedCountry = EuUkCountryCodeSchema.safeParse(monitor.entity.countryCode.toUpperCase())
  const catalogue = parsedCountry.success ? getCountryComplianceCatalogue(parsedCountry.data) : null
  const lookupSpec = (category: 'annual_accounts' | 'confirmation_statement') => {
    const match = catalogue?.exports.find(e => e.category === category)
    return resolveRegisterObligationSpec(
      monitor.entity.countryCode,
      category,
      monitor.registerName,
      match ? { obligationCode: match.obligationCode, title: match.title, authority: match.authority } : null,
    )
  }
  if (changed.has('accountsNextDue') && snapshot.accountsNextDue) {
    const spec = lookupSpec('annual_accounts')
    const saved = await applyRegisterDueDate(tx, scope, monitor.entity, spec, snapshot.accountsNextDue, todayIso, now)
    if (saved) updated.push(saved)
  }
  if (changed.has('confirmationNextDue') && snapshot.confirmationNextDue) {
    const spec = lookupSpec('confirmation_statement')
    const saved = await applyRegisterDueDate(
      tx,
      scope,
      monitor.entity,
      spec,
      snapshot.confirmationNextDue,
      todayIso,
      now,
    )
    if (saved) updated.push(saved)
  }
  return updated
}

export async function syncRegisterMonitor(
  prisma: PrismaClient,
  scope: ComplianceScope,
  monitorId: string,
  rawInput: Partial<CheckRegisterMonitorInput> = {},
  deps: SyncRegisterMonitorDeps = {},
): Promise<SyncRegisterMonitorResult> {
  const input = CheckRegisterMonitorInputSchema.parse(rawInput)
  const now = deps.now ?? new Date()

  const monitor = await prisma.financeRegisterMonitor.findFirst({
    where: { id: monitorId, organizationId: scope.organizationId, teamId: scope.teamId },
    include: { entity: true },
  })
  if (!monitor) throw new FinanceComplianceError('not_found', 'register_monitor_not_found')

  const capturedConfigVersion = monitor.configVersion
  const capturedLastCheckedAt = monitor.lastCheckedAt
  const nextCheckAt = new Date(now.getTime() + monitor.pollIntervalHours * 3_600_000)
  const todayIso = todayIsoInTimezone(now, monitor.entity.reportingTimezone)

  let nextSnapshot: RegisterSnapshot
  if (input.manualSnapshot !== undefined) {
    nextSnapshot = RegisterSnapshotSchema.parse(input.manualSnapshot)
  } else {
    const registry = deps.registry ?? createDefaultRegisterAdapterRegistry()
    const adapter = registry.get(monitor.registerCode)
    if (!adapter || !adapter.supportsLiveFetch) {
      await prisma.financeRegisterMonitor.updateMany({
        where: buildMonitorCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
        data: { lastCheckedAt: now, nextCheckAt, lastStatus: 'error', lastError: 'adapter_unavailable' },
      })
      throw new FinanceComplianceError('adapter_unavailable', `no_live_adapter:${monitor.registerCode}`)
    }
    try {
      nextSnapshot = await adapter.fetchSnapshot(monitor.externalCompanyId, {
        fetchFn: deps.fetchFn,
        apiKey: deps.apiKey,
      })
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'register_fetch_failed'
      await prisma.financeRegisterMonitor.updateMany({
        where: buildMonitorCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
        data: { lastCheckedAt: now, nextCheckAt, lastStatus: 'error', lastError: msg.slice(0, 500) },
      })
      throw new FinanceComplianceError('fetch_failed', msg)
    }
  }

  const applyChanges = input.applyChanges !== false

  return prisma.$transaction(async tx => {
    const current = await tx.financeRegisterMonitor.findUnique({ where: { id: monitor.id } })
    if (
      !current
      || current.configVersion !== capturedConfigVersion
      || (current.lastCheckedAt?.getTime() ?? 0) > (capturedLastCheckedAt?.getTime() ?? 0)
    ) {
      throw new FinanceComplianceError('conflict', 'register_monitor_stale_observation')
    }

    const appliedBaseline = parseSnapshot(current.lastSnapshotJson)
    const observedBaseline = parseSnapshot(current.observedSnapshotJson) ?? appliedBaseline
    const diffBaseline = applyChanges ? appliedBaseline : observedBaseline
    const { diffs, changeType, summary } = diffRegisterSnapshots(diffBaseline, nextSnapshot)
    const mergedObserved = mergeRegisterSnapshots(observedBaseline, nextSnapshot)
    const mergedApplied = applyChanges ? mergeRegisterSnapshots(appliedBaseline, nextSnapshot) : null
    const hasUnappliedDelta = !applyChanges
      && diffRegisterSnapshots(appliedBaseline, mergedObserved).diffs.length > 0

    const casResult = await tx.financeRegisterMonitor.updateMany({
      where: buildMonitorCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
      data: {
        lastCheckedAt: now,
        nextCheckAt,
        lastStatus: diffs.length > 0 || hasUnappliedDelta ? 'changed' : 'ok',
        lastChangedAt: diffs.length > 0 ? now : current.lastChangedAt,
        observedSnapshotJson: mergedObserved as Prisma.InputJsonValue,
        ...(mergedApplied ? { lastSnapshotJson: mergedApplied as Prisma.InputJsonValue } : {}),
        lastError: null,
      },
    })
    if (casResult.count === 0) {
      throw new FinanceComplianceError('conflict', 'register_monitor_stale_observation')
    }

    const updatedMonitor = await tx.financeRegisterMonitor.findUniqueOrThrow({
      where: { id: monitor.id },
      include: monitorEntitySelect,
    })

    if (diffs.length === 0) {
      return { monitor: serializeMonitor(updatedMonitor), changeEvent: null, updatedObligations: [] }
    }

    const event = await tx.financeRegisterChangeEvent.create({
      data: {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        entityId: monitor.entityId,
        monitorId: monitor.id,
        registerCode: monitor.registerCode,
        detectedAt: now,
        publishedDate: nextSnapshot.publishedDate ?? todayIso,
        changeType,
        summary,
        diffJson: diffs as unknown as Prisma.InputJsonValue,
        appliedToEntity: applyChanges,
      },
      include: monitorEntitySelect,
    })

    const updatedObligations = applyChanges
      ? await applySnapshotChanges(tx, scope, monitor, diffs, nextSnapshot, todayIso, now)
      : []

    return {
      monitor: serializeMonitor(updatedMonitor),
      changeEvent: serializeChangeEvent(event),
      updatedObligations,
    }
  })
}
