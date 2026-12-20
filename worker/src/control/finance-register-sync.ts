import { Prisma, type PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { safeFetch } from '@nessie/runtime'
import {
  RegisterSnapshotSchema,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'
import {
  DEFAULT_REMINDER_DAYS,
  LIVE_REGISTER_CODES,
  computeNextReminderAt,
  createDefaultRegisterAdapterRegistry,
  deriveObligationStatus,
  diffRegisterSnapshots,
  mergeRegisterSnapshots,
  normalizeReminderDays,
  resolveRegisterObligationSpec,
  todayIsoInTimezone,
  type NationalRegisterAdapterRegistry,
} from '@nessie/team-admin'

export const FINANCE_REGISTER_SYNC_LOCK_NAME = 'finance-register-sync'
export const FINANCE_REGISTER_SYNC_INTERVAL_MS = 30 * 60 * 1000

export { computeNextReminderAt }

export type RegisterSyncFetchFn = typeof safeFetch

export interface FinanceRegisterSweepOptions {
  now?: Date
  limit?: number
  fetchFn?: RegisterSyncFetchFn
  companiesHouseApiKey?: string
  registry?: NationalRegisterAdapterRegistry
}

export interface FinanceRegisterSweepResult {
  checked: number
  changed: number
  remindersAdvanced: number
  errors: Array<{ monitorId: string; error: string }>
}

function buildCasWhere(monitorId: string, capturedConfigVersion: number, capturedLastCheckedAt: Date | null) {
  return {
    id: monitorId,
    configVersion: capturedConfigVersion,
    OR: [
      { lastCheckedAt: null },
      ...(capturedLastCheckedAt ? [{ lastCheckedAt: { lte: capturedLastCheckedAt } }] : []),
    ],
  }
}

function parseSnapshotSafe(raw: unknown): RegisterSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const parsed = RegisterSnapshotSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

async function applyDueDateFromRegister(
  tx: Prisma.TransactionClient,
  monitor: {
    organizationId: string
    teamId: string
    entityId: string
    registerName: string
    countryCode: string
    entity?: { reportingTimezone?: string | null } | null
  },
  category: 'annual_accounts' | 'confirmation_statement',
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<void> {
  const spec = resolveRegisterObligationSpec(monitor.countryCode, category, monitor.registerName)
  const dueYear = dueDate.slice(0, 4)
  const prevYear = String(Number(dueYear) - 1)
  const timeZone = monitor.entity?.reportingTimezone ?? 'UTC'
  const isClosed = (status: string) => status === 'submitted' || status === 'dismissed'

  const exact = await tx.financeComplianceObligation.findUnique({
    where: {
      entityId_obligationCode_periodKey: {
        entityId: monitor.entityId,
        obligationCode: spec.obligationCode,
        periodKey: dueYear,
      },
    },
  })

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
      return
    } else {
      targetPeriodKey = `${dueYear}-register`
      const fallback = await tx.financeComplianceObligation.findUnique({
        where: {
          entityId_obligationCode_periodKey: {
            entityId: monitor.entityId,
            obligationCode: spec.obligationCode,
            periodKey: targetPeriodKey,
          },
        },
      })
      if (fallback && isClosed(fallback.status)) return
      if (fallback) {
        targetId = fallback.id
        targetReminderDays = normalizeReminderDays(fallback.reminderDaysBefore)
        targetStatus = fallback.status
      }
    }
  } else {
    const periodMatch = await tx.financeComplianceObligation.findFirst({
      where: {
        organizationId: monitor.organizationId,
        teamId: monitor.teamId,
        entityId: monitor.entityId,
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

  const nextReminderAt = computeNextReminderAt(dueDate, targetReminderDays, now, timeZone)
  const status = deriveObligationStatus(targetStatus, dueDate, todayIso)
  const patch = {
    dueDate,
    statutoryDueDate: dueDate,
    adjustedBy: 'register_sync',
    adjustmentReason: 'Updated from same-day national register sync',
    source: 'national_register',
    nextReminderAt,
    status,
  }
  if (targetId) {
    await tx.financeComplianceObligation.update({ where: { id: targetId }, data: patch })
    return
  }
  await tx.financeComplianceObligation.create({
    data: {
      organizationId: monitor.organizationId,
      teamId: monitor.teamId,
      entityId: monitor.entityId,
      obligationCode: spec.obligationCode,
      periodKey: targetPeriodKey,
      title: spec.title,
      category: spec.category,
      exportFormat: 'portal',
      authority: spec.authority,
      cadence: 'annual',
      reminderDaysBefore: targetReminderDays as Prisma.InputJsonValue,
      ...patch,
    },
  })
}

export async function sweepDueFinanceRegisterMonitors(
  prisma: PrismaClient,
  opts: FinanceRegisterSweepOptions = {},
): Promise<FinanceRegisterSweepResult> {
  const now = opts.now ?? new Date()
  const fetchFn = opts.fetchFn ?? safeFetch
  const limit = opts.limit ?? 25
  const registry = opts.registry ?? createDefaultRegisterAdapterRegistry()

  const monitors = await prisma.financeRegisterMonitor.findMany({
    where: {
      enabled: true,
      monitorMode: 'auto_api',
      registerCode: { in: [...LIVE_REGISTER_CODES] },
      OR: [{ nextCheckAt: null }, { nextCheckAt: { lte: now } }],
    },
    include: { entity: { select: { reportingTimezone: true } } },
    orderBy: [{ nextCheckAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take: limit,
  })

  const result: FinanceRegisterSweepResult = { checked: 0, changed: 0, remindersAdvanced: 0, errors: [] }

  for (const monitor of monitors) {
    const capturedConfigVersion = monitor.configVersion ?? 1
    const capturedLastCheckedAt = monitor.lastCheckedAt ?? null
    const nextCheckAt = new Date(now.getTime() + monitor.pollIntervalHours * 3_600_000)
    const timeZone = monitor.entity?.reportingTimezone ?? 'UTC'
    const todayIso = todayIsoInTimezone(now, timeZone)
    result.checked += 1
    try {
      const adapter = registry.get(monitor.registerCode)
      if (!adapter || !adapter.supportsLiveFetch) {
        throw new Error(`unsupported_live_register:${monitor.registerCode}`)
      }
      const nextSnapshot = await adapter.fetchSnapshot(monitor.externalCompanyId, {
        fetchFn,
        apiKey: opts.companiesHouseApiKey,
      })
      const didChange = await prisma.$transaction(async (tx) => {
        const current = await tx.financeRegisterMonitor.findUnique({ where: { id: monitor.id } })
        if (
          !current
          || current.configVersion !== capturedConfigVersion
          || (current.lastCheckedAt?.getTime() ?? 0) > (capturedLastCheckedAt?.getTime() ?? 0)
        ) {
          return false
        }
        const prevApplied = parseSnapshotSafe(current.lastSnapshotJson)
        const prevObserved = parseSnapshotSafe(current.observedSnapshotJson) ?? prevApplied
        const { diffs, changeType, summary } = diffRegisterSnapshots(prevApplied, nextSnapshot)
        const mergedApplied = mergeRegisterSnapshots(prevApplied, nextSnapshot)
        const mergedObserved = mergeRegisterSnapshots(prevObserved, nextSnapshot)
        const casResult = await tx.financeRegisterMonitor.updateMany({
          where: buildCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
          data: {
            lastCheckedAt: now,
            nextCheckAt,
            lastStatus: diffs.length > 0 ? 'changed' : 'ok',
            lastError: null,
            lastSnapshotJson: mergedApplied as Prisma.InputJsonValue,
            observedSnapshotJson: mergedObserved as Prisma.InputJsonValue,
            ...(diffs.length > 0 ? { lastChangedAt: now } : {}),
          },
        })
        if (casResult.count === 0) return false
        if (diffs.length === 0) return false
        await tx.financeRegisterChangeEvent.create({
          data: {
            organizationId: monitor.organizationId,
            teamId: monitor.teamId,
            entityId: monitor.entityId,
            monitorId: monitor.id,
            registerCode: monitor.registerCode,
            changeType,
            summary,
            diffJson: diffs as unknown as Prisma.InputJsonValue,
            appliedToEntity: true,
            detectedAt: now,
          },
        })
        const changedFields = new Set(diffs.map(d => d.field))
        const entityPatch: Prisma.FinanceEntityUpdateInput = {}
        if (changedFields.has('legalName') && nextSnapshot.legalName) entityPatch.legalName = nextSnapshot.legalName
        if (changedFields.has('vatNumber') && nextSnapshot.vatNumber !== undefined) {
          entityPatch.vatNumber = nextSnapshot.vatNumber ?? null
        }
        if (changedFields.has('vatStatus')) {
          if (nextSnapshot.vatStatus === 'registered') entityPatch.vatRegistered = true
          if (nextSnapshot.vatStatus === 'not_registered') entityPatch.vatRegistered = false
        }
        if (Object.keys(entityPatch).length > 0) {
          await tx.financeEntity.update({ where: { id: monitor.entityId }, data: entityPatch })
        }
        if (changedFields.has('accountsNextDue') && nextSnapshot.accountsNextDue) {
          await applyDueDateFromRegister(tx, monitor, 'annual_accounts', nextSnapshot.accountsNextDue, todayIso, now)
        }
        if (changedFields.has('confirmationNextDue') && nextSnapshot.confirmationNextDue) {
          await applyDueDateFromRegister(
            tx,
            monitor,
            'confirmation_statement',
            nextSnapshot.confirmationNextDue,
            todayIso,
            now,
          )
        }
        return true
      })
      if (didChange) result.changed += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result.errors.push({ monitorId: monitor.id, error: message })
      await prisma.financeRegisterMonitor.updateMany({
        where: buildCasWhere(monitor.id, capturedConfigVersion, capturedLastCheckedAt),
        data: { lastCheckedAt: now, nextCheckAt, lastStatus: 'error', lastError: message.slice(0, 400) },
      })
    }
  }

  const dueObligations = await prisma.financeComplianceObligation.findMany({
    where: {
      status: { notIn: ['submitted', 'dismissed'] },
      nextReminderAt: { not: null, lte: now },
    },
    include: { entity: { select: { reportingTimezone: true } } },
    orderBy: [{ nextReminderAt: 'asc' }],
    take: limit,
  })
  for (const ob of dueObligations) {
    const timeZone = ob.entity?.reportingTimezone ?? 'UTC'
    const obTodayIso = todayIsoInTimezone(now, timeZone)
    const days = normalizeReminderDays(ob.reminderDaysBefore)
    await prisma.financeComplianceObligation.update({
      where: { id: ob.id },
      data: {
        status: deriveObligationStatus(ob.status, ob.dueDate, obTodayIso),
        nextReminderAt: computeNextReminderAt(ob.dueDate, days, now, timeZone),
        lastRemindedAt: now,
      },
    })
    result.remindersAdvanced += 1
  }

  return result
}

export const startFinanceRegisterSyncSweep = (deps: {
  prisma: PrismaClient
  pool: SweepLockPool
  abortSignal: AbortSignal
}): (() => void) => {
  const intervalMs = (() => {
    const envMs = Number(process.env.NESSIE_FINANCE_REGISTER_SWEEP_MS)
    return Number.isFinite(envMs) && envMs > 0 ? envMs : FINANCE_REGISTER_SYNC_INTERVAL_MS
  })()
  const tick = () => {
    if (deps.abortSignal.aborted) return
    void withSweepLock(deps.pool, FINANCE_REGISTER_SYNC_LOCK_NAME, () =>
      sweepDueFinanceRegisterMonitors(deps.prisma),
    ).catch((error: unknown) => {
      console.error('[worker.finance-register-sync] failed', error)
    })
  }
  tick()
  const timer = setInterval(tick, intervalMs)
  return () => clearInterval(timer)
}
