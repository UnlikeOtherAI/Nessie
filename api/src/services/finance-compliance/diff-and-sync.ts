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

async function applyRegisterDueDate(
  tx: Prisma.TransactionClient,
  scope: ComplianceScope,
  entity: PrismaEntity,
  spec: { obligationCode: string; title: string; category: string; authority: string },
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<FinanceComplianceObligation | null> {
  const dueYear = dueDate.slice(0, 4)
  const prevYear = String(Number(dueYear) - 1)
  const exact = await tx.financeComplianceObligation.findUnique({
    where: {
      entityId_obligationCode_periodKey: {
        entityId: entity.id,
        obligationCode: spec.obligationCode,
        periodKey: dueYear,
      },
    },
    include: obligationEntitySelect,
  })
  const isClosed = (status: string) => status === 'submitted' || status === 'dismissed'
  let targetId: string | null = null
  let targetPeriodKey = dueYear
  let targetReminderDays: number[] = [...DEFAULT_REMINDER_DAYS]
  let targetStatus = 'upcoming'

  if (exact) {
    if (!isClosed(exact.status)) {
      targetId = exact.id
      targetReminderDays = normalizeReminderDays(exact.reminderDaysBefore)
      targetStatus = exact.status
    } else if (exact.dueDate === dueDate) {
      return null
    } else {
      targetPeriodKey = `${dueYear}-register`
      const fallback = await tx.financeComplianceObligation.findUnique({
        where: {
          entityId_obligationCode_periodKey: {
            entityId: entity.id,
            obligationCode: spec.obligationCode,
            periodKey: targetPeriodKey,
          },
        },
      })
      if (fallback && isClosed(fallback.status)) return null
      if (fallback) {
        targetId = fallback.id
        targetReminderDays = normalizeReminderDays(fallback.reminderDaysBefore)
        targetStatus = fallback.status
      }
    }
  } else {
    const periodMatch = await tx.financeComplianceObligation.findFirst({
      where: {
        organizationId: scope.organizationId,
        teamId: scope.teamId,
        entityId: entity.id,
        obligationCode: spec.obligationCode,
        status: { notIn: ['submitted', 'dismissed'] },
        OR: [{ periodKey: dueYear }, { periodKey: prevYear }, { dueDate: { startsWith: `${dueYear}-` } }],
      },
      orderBy: { dueDate: 'asc' },
    })
    if (periodMatch) {
      targetId = periodMatch.id
      targetReminderDays = normalizeReminderDays(periodMatch.reminderDaysBefore)
      targetStatus = periodMatch.status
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
  const saved = targetId
    ? await tx.financeComplianceObligation.update({
        where: { id: targetId },
        data: syncPatch,
        include: obligationEntitySelect,
      })
    : await tx.financeComplianceObligation.create({
        data: {
          organizationId: scope.organizationId,
          teamId: scope.teamId,
          entityId: entity.id,
          obligationCode: spec.obligationCode,
          periodKey: targetPeriodKey,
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
    const { diffs, changeType, summary } = diffRegisterSnapshots(appliedBaseline, nextSnapshot)
    const mergedObserved = mergeRegisterSnapshots(observedBaseline, nextSnapshot)
    const mergedApplied = applyChanges ? mergeRegisterSnapshots(appliedBaseline, nextSnapshot) : null

    const casResult = await tx.financeRegisterMonitor.updateMany({
      where: buildMonitorCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
      data: {
        lastCheckedAt: now,
        nextCheckAt,
        lastStatus: diffs.length > 0 ? 'changed' : 'ok',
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
