import { Prisma, type PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { safeFetch } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  RegisterSnapshotSchema,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'
import {
  DEFAULT_REMINDER_DAYS,
  LIVE_REGISTER_CODES,
  checkPolicy,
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
} from '@nessie/team-admin'

export const FINANCE_REGISTER_SYNC_LOCK_NAME = 'finance-register-sync'
export const FINANCE_REGISTER_SYNC_INTERVAL_MS = 30 * 60 * 1000

export { computeNextReminderAt }

export type RegisterSyncFetchFn = typeof safeFetch

export interface ComplianceReminderDeliveryInput {
  obligation: {
    id: string
    organizationId: string
    teamId: string
    entityId: string
    obligationCode: string
    title: string
    authority: string
    dueDate: string
    status: string
    nextReminderAt: Date | null
    entity?: { reportingTimezone?: string | null; countryCode?: string | null } | null
  }
  now: Date
  tx: Prisma.TransactionClient
}

export interface ComplianceReminderDeliveryResult {
  deliveredCount: number
  receiptId?: string
}

export type DeliverComplianceReminderFn = (
  input: ComplianceReminderDeliveryInput,
) => Promise<ComplianceReminderDeliveryResult>

export interface FinanceRegisterSweepOptions {
  now?: Date
  limit?: number
  fetchFn?: RegisterSyncFetchFn
  companiesHouseApiKey?: string
  registry?: NationalRegisterAdapterRegistry
  deliverReminder?: DeliverComplianceReminderFn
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

async function deliverComplianceReminderViaUserAlerts(
  input: ComplianceReminderDeliveryInput,
): Promise<ComplianceReminderDeliveryResult> {
  const { obligation, now, tx } = input
  const members = await tx.teamMember.findMany({
    where: {
      teamId: obligation.teamId,
      user: { organizationMembers: { some: { organizationId: obligation.organizationId, deactivatedAt: null } } },
    },
    select: {
      userId: true,
      role: true,
      user: { select: { organizationMembers: {
        where: { organizationId: obligation.organizationId, deactivatedAt: null }, select: { role: true },
      } } },
    },
  })
  const seen = new Set<string>()
  const userIds: string[] = []
  for (const m of members) {
    if (seen.has(m.userId)) continue
    seen.add(m.userId)
    const roleList = Array.from(new Set([
      ...(m.role ? [m.role] : []), ...((m.user?.organizationMembers ?? []).map(om => om.role)),
    ]))
    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: m.userId, roles: roleList.length > 0 ? roleList : ['member'] },
      tenant: { organizationId: obligation.organizationId, teamId: obligation.teamId },
      actionContext: { requestId: `finance-compliance-reminder:${obligation.id}` },
    })
    if ((await checkPolicy(tx, actorContext, 'finance_cash', 'view')).allowed) userIds.push(m.userId)
  }
  if (userIds.length === 0) return { deliveredCount: 0 }
  const scheduleKey = obligation.nextReminderAt?.toISOString() ?? now.toISOString().slice(0, 10)
  const eventKey = `finance-compliance-reminder:${obligation.id}:${obligation.dueDate}:${scheduleKey}`
  const timeZone = obligation.entity?.reportingTimezone ?? 'UTC'
  const todayIso = todayIsoInTimezone(now, timeZone)
  const daysRemaining = computeDaysRemaining(obligation.dueDate, todayIso)
  const countryCode = obligation.entity?.countryCode ?? obligation.obligationCode.slice(0, 2).toUpperCase()
  const metadata: Prisma.InputJsonObject = {
    source: 'finance_compliance',
    obligationId: obligation.id,
    entityId: obligation.entityId,
    teamId: obligation.teamId,
    countryCode,
    obligationCode: obligation.obligationCode,
    title: obligation.title,
    authority: obligation.authority,
    dueDate: obligation.dueDate,
    daysRemaining,
    route: `/finance/live/compliance?entityId=${obligation.entityId}`,
  }
  const created = await tx.userAlert.createMany({
    data: userIds.map(userId => ({
      organizationId: obligation.organizationId,
      userId,
      kind: 'task_due' as const,
      eventKey,
      metadata,
    })),
    skipDuplicates: true,
  })
  return {
    deliveredCount: created.count,
    ...(created.count > 0 ? { receiptId: eventKey } : {}),
  }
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
    entity?: {
      reportingTimezone?: string | null
      fiscalYearStartMonth?: number | null
      fiscalYearStartDay?: number | null
    } | null
  },
  category: 'annual_accounts' | 'confirmation_statement',
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<void> {
  const spec = resolveRegisterObligationSpec(monitor.countryCode, category, monitor.registerName)
  const timeZone = monitor.entity?.reportingTimezone ?? 'UTC'
  const expectedPeriod = derivePeriodEndingBefore(
    dueDate,
    monitor.entity?.fiscalYearStartMonth,
    monitor.entity?.fiscalYearStartDay,
  )

  const exact = await tx.financeComplianceObligation.findUnique({
    where: {
      entityId_obligationCode_periodKey: {
        entityId: monitor.entityId,
        obligationCode: spec.obligationCode,
        periodKey: expectedPeriod.periodKey,
      },
    },
  })

  let targetId: string | null = null
  let targetReminderDays: number[] = [...DEFAULT_REMINDER_DAYS]
  let targetStatus = 'upcoming'

  if (exact) {
    if (CLOSED_OBLIGATION_STATUS_SET.has(exact.status)) return
    if (exact.periodEnd && exact.periodEnd >= dueDate) return
    targetId = exact.id
    targetReminderDays = normalizeReminderDays(exact.reminderDaysBefore)
    targetStatus = exact.status
  } else {
    const openSamePeriodEnd = await tx.financeComplianceObligation.findFirst({
      where: {
        organizationId: monitor.organizationId,
        teamId: monitor.teamId,
        entityId: monitor.entityId,
        obligationCode: spec.obligationCode,
        status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
        periodEnd: expectedPeriod.periodEnd,
      },
      orderBy: [{ dueDate: 'desc' }],
    })
    if (openSamePeriodEnd) {
      targetId = openSamePeriodEnd.id
      targetReminderDays = normalizeReminderDays(openSamePeriodEnd.reminderDaysBefore)
      targetStatus = openSamePeriodEnd.status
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
    await tx.financeComplianceObligation.updateMany({
      where: {
        id: targetId,
        status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
        OR: [{ periodEnd: null }, { periodEnd: { lt: dueDate } }],
      },
      data: patch,
    })
    return
  }
  await tx.financeComplianceObligation.create({
    data: {
      organizationId: monitor.organizationId,
      teamId: monitor.teamId,
      entityId: monitor.entityId,
      obligationCode: spec.obligationCode,
      periodKey: expectedPeriod.periodKey,
      periodStart: expectedPeriod.periodStart,
      periodEnd: expectedPeriod.periodEnd,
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
    include: {
      entity: {
        select: { reportingTimezone: true, fiscalYearStartMonth: true, fiscalYearStartDay: true },
      },
    },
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

  const deliverReminder = opts.deliverReminder ?? deliverComplianceReminderViaUserAlerts
  const dueObligations = await prisma.financeComplianceObligation.findMany({
    where: {
      status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
      nextReminderAt: { not: null, lte: now },
    },
    include: { entity: { select: { reportingTimezone: true, countryCode: true } } },
    orderBy: [{ nextReminderAt: 'asc' }],
    take: limit,
  })
  for (const ob of dueObligations) {
    const timeZone = ob.entity?.reportingTimezone ?? 'UTC'
    const obTodayIso = todayIsoInTimezone(now, timeZone)
    const days = normalizeReminderDays(ob.reminderDaysBefore)
    try {
      const advanced = await prisma.$transaction(async (tx) => {
        const delivery = await deliverReminder({ obligation: ob, now, tx })
        if (delivery.deliveredCount <= 0 && !delivery.receiptId) {
          return false
        }
        const updated = await tx.financeComplianceObligation.updateMany({
          where: {
            id: ob.id,
            status: { notIn: [...CLOSED_OBLIGATION_STATUSES] },
          },
          data: {
            status: deriveObligationStatus(ob.status, ob.dueDate, obTodayIso),
            nextReminderAt: computeNextReminderAt(ob.dueDate, days, now, timeZone),
            lastRemindedAt: now,
          },
        })
        return updated.count > 0
      })
      if (advanced) result.remindersAdvanced += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result.errors.push({ monitorId: ob.id, error: message })
    }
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
