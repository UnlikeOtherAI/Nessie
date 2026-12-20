import type { FinanceEntity as PrismaEntity, Prisma, PrismaClient } from '@prisma/client'
import {
  CheckRegisterMonitorInputSchema,
  RegisterSnapshotSchema,
  type CheckRegisterMonitorInput,
  type FinanceComplianceObligation,
  type FinanceRegisterChangeEvent,
  type FinanceRegisterMonitor,
  type RegisterChangeType,
  type RegisterDiffEntry,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'
import { getCountryComplianceCatalogue } from './catalogue.js'
import {
  createDefaultRegisterAdapterRegistry,
  type NationalRegisterAdapterRegistry,
  type RegisterFetchFn,
} from './register-adapters.js'
import {
  DEFAULT_REMINDER_DAYS,
  FinanceComplianceError,
  computeDaysRemaining,
  computeNextReminderAt,
  deriveObligationStatus,
  normalizeReminderDays,
  parseSnapshot,
  serializeChangeEvent,
  serializeMonitor,
  serializeObligation,
  toIsoDateString,
  type ComplianceScope,
} from './serializers.js'

export { computeDaysRemaining, computeNextReminderAt, deriveObligationStatus }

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

const DIFF_FIELDS: ReadonlyArray<{ key: keyof RegisterSnapshot; label: string }> = [
  { key: 'legalName', label: 'Legal name' },
  { key: 'companyStatus', label: 'Company status' },
  { key: 'registeredAddress', label: 'Registered address' },
  { key: 'vatNumber', label: 'VAT number' },
  { key: 'vatStatus', label: 'VAT status' },
  { key: 'accountsNextDue', label: 'Accounts due date' },
  { key: 'confirmationNextDue', label: 'Confirmation statement due date' },
  { key: 'officersSummary', label: 'Officers' },
]

function normalizeValue(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function inferChangeType(diffs: readonly RegisterDiffEntry[]): RegisterChangeType {
  const fields = new Set(diffs.map(d => d.field))
  if (fields.has('accountsNextDue') || fields.has('confirmationNextDue')) return 'due_date_changed'
  if (fields.has('vatNumber') || fields.has('vatStatus')) return 'vat_status_change'
  if (fields.has('companyStatus')) return 'status_change'
  if (fields.has('officersSummary')) return 'officer_change'
  if (fields.has('legalName') || fields.has('registeredAddress')) return 'profile_update'
  return 'manual_observation'
}

function buildDiffSummary(diffs: readonly RegisterDiffEntry[]): string {
  if (diffs.length === 0) return 'No register changes detected.'
  const parts = diffs.map(entry => {
    const label = DIFF_FIELDS.find(f => f.key === entry.field)?.label ?? entry.field
    if (entry.before === null) return `${label} set to ${entry.after}`
    if (entry.after === null) return `${label} cleared (was ${entry.before})`
    return `${label}: ${entry.before} -> ${entry.after}`
  })
  const joined = parts.join('; ')
  return joined.length <= 400 ? joined : `${joined.slice(0, 397)}...`
}

export function diffRegisterSnapshots(
  before: RegisterSnapshot | null,
  after: RegisterSnapshot,
): { diffs: RegisterDiffEntry[]; changeType: RegisterChangeType; summary: string } {
  const diffs: RegisterDiffEntry[] = []
  for (const { key } of DIFF_FIELDS) {
    if (after[key] === undefined) continue
    const prevVal = normalizeValue(before?.[key])
    const nextVal = normalizeValue(after[key])
    if (prevVal !== nextVal) {
      diffs.push({ field: key, before: prevVal, after: nextVal })
    }
  }
  return { diffs, changeType: inferChangeType(diffs), summary: buildDiffSummary(diffs) }
}

function mergeSnapshots(before: RegisterSnapshot | null, after: RegisterSnapshot): RegisterSnapshot {
  const merged: RegisterSnapshot = { ...(before ?? {}) }
  for (const key of Object.keys(after) as Array<keyof RegisterSnapshot>) {
    if (after[key] !== undefined) merged[key] = after[key]
  }
  return RegisterSnapshotSchema.parse(merged)
}

async function applyRegisterDueDate(
  tx: Prisma.TransactionClient,
  scope: ComplianceScope,
  entity: PrismaEntity,
  spec: { obligationCode: string; title: string; category: string; authority: string },
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<FinanceComplianceObligation> {
  const existing = await tx.financeComplianceObligation.findFirst({
    where: {
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      entityId: entity.id,
      OR: [{ obligationCode: spec.obligationCode }, { category: spec.category }],
      status: { notIn: ['submitted', 'dismissed'] },
    },
    orderBy: { dueDate: 'desc' },
  })
  const reminderDays = existing
    ? normalizeReminderDays(existing.reminderDaysBefore)
    : [...DEFAULT_REMINDER_DAYS]
  const nextReminderAt = computeNextReminderAt(dueDate, reminderDays, now)
  const status = deriveObligationStatus(existing?.status ?? 'upcoming', dueDate, todayIso)
  const syncPatch = {
    dueDate,
    statutoryDueDate: dueDate,
    adjustedBy: 'register_sync',
    adjustmentReason: 'Updated from national register sync',
    source: 'national_register',
    nextReminderAt,
    status,
  }
  const entitySelect = { entity: { select: { name: true, countryCode: true, currency: true } } }
  const saved = existing
    ? await tx.financeComplianceObligation.update({
        where: { id: existing.id },
        data: syncPatch,
        include: entitySelect,
      })
    : await tx.financeComplianceObligation.upsert({
        where: {
          entityId_obligationCode_periodKey: {
            entityId: entity.id,
            obligationCode: spec.obligationCode,
            periodKey: dueDate.slice(0, 4),
          },
        },
        update: syncPatch,
        create: {
          organizationId: scope.organizationId,
          teamId: scope.teamId,
          entityId: entity.id,
          obligationCode: spec.obligationCode,
          periodKey: dueDate.slice(0, 4),
          title: spec.title,
          category: spec.category,
          exportFormat: 'portal',
          authority: spec.authority,
          cadence: 'annual',
          reminderDaysBefore: reminderDays,
          ...syncPatch,
          adjustmentReason: 'Synced from national register',
        },
        include: entitySelect,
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
  if (changed.has('vatNumber')) entityPatch.vatNumber = snapshot.vatNumber ?? null
  if (changed.has('vatStatus')) {
    if (snapshot.vatStatus === 'registered') entityPatch.vatRegistered = true
    if (snapshot.vatStatus === 'not_registered') entityPatch.vatRegistered = false
  }
  if (Object.keys(entityPatch).length > 0) {
    await tx.financeEntity.update({ where: { id: monitor.entityId }, data: entityPatch })
  }

  const updated: FinanceComplianceObligation[] = []
  const cc = monitor.entity.countryCode.toLowerCase()
  const upper = monitor.entity.countryCode.toUpperCase()
  const catalogue = getCountryComplianceCatalogue(upper)
  const findSpec = (
    category: 'annual_accounts' | 'confirmation_statement',
    fallbackCode: string,
    fallbackTitle: string,
  ) => {
    const match = catalogue?.exports.find(e => e.category === category)
    return {
      obligationCode: match?.code ?? fallbackCode,
      title: match?.name ?? fallbackTitle,
      category,
      authority: match?.authority ?? monitor.registerName,
    }
  }
  if (changed.has('accountsNextDue') && snapshot.accountsNextDue) {
    const spec = findSpec('annual_accounts', `${cc}_annual_accounts`, `${upper} Annual Accounts`)
    updated.push(
      await applyRegisterDueDate(tx, scope, monitor.entity, spec, snapshot.accountsNextDue, todayIso, now),
    )
  }
  if (changed.has('confirmationNextDue') && snapshot.confirmationNextDue) {
    const spec = findSpec('confirmation_statement', `${cc}_confirmation_statement`, `${upper} Confirmation Statement`)
    updated.push(
      await applyRegisterDueDate(
        tx,
        scope,
        monitor.entity,
        spec,
        snapshot.confirmationNextDue,
        todayIso,
        now,
      ),
    )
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
  const todayIso = toIsoDateString(now)

  const monitor = await prisma.financeRegisterMonitor.findFirst({
    where: { id: monitorId, organizationId: scope.organizationId, teamId: scope.teamId },
    include: { entity: true },
  })
  if (!monitor) throw new FinanceComplianceError('not_found', 'register_monitor_not_found')

  let nextSnapshot: RegisterSnapshot
  if (input.manualSnapshot !== undefined) {
    nextSnapshot = RegisterSnapshotSchema.parse(input.manualSnapshot)
  } else {
    const registry = deps.registry ?? createDefaultRegisterAdapterRegistry()
    const adapter = registry.get(monitor.registerCode)
    if (!adapter || !adapter.supportsLiveFetch) {
      await prisma.financeRegisterMonitor.update({
        where: { id: monitor.id },
        data: { lastCheckedAt: now, lastStatus: 'error', lastError: 'adapter_unavailable' },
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
      await prisma.financeRegisterMonitor.update({
        where: { id: monitor.id },
        data: { lastCheckedAt: now, lastStatus: 'error', lastError: msg.slice(0, 500) },
      })
      throw new FinanceComplianceError('fetch_failed', msg)
    }
  }

  const prevSnapshot = parseSnapshot(monitor.lastSnapshotJson)
  const { diffs, changeType, summary } = diffRegisterSnapshots(prevSnapshot, nextSnapshot)
  const mergedSnapshot = mergeSnapshots(prevSnapshot, nextSnapshot)
  const applyChanges = input.applyChanges !== false

  return prisma.$transaction(async tx => {
    const updatedMonitor = await tx.financeRegisterMonitor.update({
      where: { id: monitor.id },
      data: {
        lastCheckedAt: now,
        lastStatus: diffs.length > 0 ? 'changed' : 'ok',
        lastChangedAt: diffs.length > 0 ? now : monitor.lastChangedAt,
        lastSnapshotJson: mergedSnapshot as Prisma.InputJsonValue,
        lastError: null,
      },
      include: { entity: { select: { name: true, countryCode: true } } },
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
      include: { entity: { select: { name: true, countryCode: true } } },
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
