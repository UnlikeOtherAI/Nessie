import { Prisma, type PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { safeFetch } from '@nessie/runtime'
import {
  RegisterSnapshotSchema,
  type RegisterChangeType,
  type RegisterDiffEntry,
  type RegisterSnapshot,
} from '@nessie/schemas/finance-compliance'

export const FINANCE_REGISTER_SYNC_LOCK_NAME = 'finance-register-sync'
export const FINANCE_REGISTER_SYNC_INTERVAL_MS = 30 * 60 * 1000

const LIVE_REGISTER_CODES = new Set([
  'cz_ares',
  'gb_companies_house',
  'fr_annuaire_entreprises',
  'fi_prh_ytj',
])
const DIFF_FIELDS: ReadonlyArray<keyof RegisterSnapshot> = [
  'legalName',
  'companyStatus',
  'registeredAddress',
  'vatNumber',
  'vatStatus',
  'accountsNextDue',
  'confirmationNextDue',
  'officersSummary',
]
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/
const DAY_MS = 86_400_000

export type RegisterSyncFetchFn = typeof safeFetch

export interface FinanceRegisterSweepOptions {
  now?: Date
  limit?: number
  fetchFn?: RegisterSyncFetchFn
  companiesHouseApiKey?: string
}

export interface FinanceRegisterSweepResult {
  checked: number
  changed: number
  remindersAdvanced: number
  errors: Array<{ monitorId: string; error: string }>
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const toIsoDate = (v: unknown): string | undefined => {
  const s = nonEmpty(v)
  return s && ISO_DATE_RE.test(s) ? s.slice(0, 10) : undefined
}
const todayIsoOf = (now: Date): string => now.toISOString().slice(0, 10)

async function fetchLiveSnapshot(
  registerCode: string,
  companyId: string,
  opts: { fetchFn: RegisterSyncFetchFn; companiesHouseApiKey?: string },
): Promise<RegisterSnapshot> {
  const id = companyId.trim()
  if (registerCode === 'cz_ares') {
    const res = await opts.fetchFn(
      `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${encodeURIComponent(id)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!res.ok) throw new Error(`cz_ares_http_${res.status}`)
    const data = await res.json() as Record<string, unknown>
    const sidlo = isRecord(data.sidlo) ? data.sidlo : null
    const reg = isRecord(data.seznamRegistraci) ? data.seznamRegistraci : null
    const vatReg = nonEmpty(reg?.stavZdrojeDph) === 'AKTIVNI'
    return RegisterSnapshotSchema.parse({
      legalName: nonEmpty(data.obchodniJmeno),
      companyStatus: nonEmpty(reg?.stavZdrojeVr) ?? 'active',
      registeredAddress: nonEmpty(sidlo?.textovaAdresa),
      vatNumber: nonEmpty(data.dic),
      vatStatus: vatReg ? 'registered' : 'not_registered',
    })
  }
  if (registerCode === 'gb_companies_house') {
    const key = (opts.companiesHouseApiKey ?? process.env.COMPANIES_HOUSE_API_KEY ?? '').trim()
    if (!key) throw new Error('companies_house_api_key_missing')
    const auth = Buffer.from(`${key}:`, 'utf8').toString('base64')
    const res = await opts.fetchFn(
      `https://api.company-information.service.gov.uk/company/${encodeURIComponent(id)}`,
      { headers: { accept: 'application/json', authorization: `Basic ${auth}` } },
    )
    if (!res.ok) throw new Error(`gb_ch_http_${res.status}`)
    const data = await res.json() as Record<string, unknown>
    const addr = isRecord(data.registered_office_address) ? data.registered_office_address : null
    const acc = isRecord(data.accounts) ? data.accounts : null
    const nextAcc = isRecord(acc?.next_accounts) ? acc.next_accounts : null
    const cs = isRecord(data.confirmation_statement) ? data.confirmation_statement : null
    const parts = ['address_line_1', 'address_line_2', 'locality', 'postal_code']
      .map(k => nonEmpty(addr?.[k]))
      .filter((x): x is string => Boolean(x))
    return RegisterSnapshotSchema.parse({
      legalName: nonEmpty(data.company_name),
      companyStatus: nonEmpty(data.company_status),
      registeredAddress: parts.length ? parts.join(', ') : undefined,
      accountsNextDue: toIsoDate(acc?.next_due) ?? toIsoDate(nextAcc?.due_on),
      confirmationNextDue: toIsoDate(cs?.next_due),
    })
  }
  if (registerCode === 'fr_annuaire_entreprises') {
    const clean = id.replace(/\s+/g, '')
    const res = await opts.fetchFn(
      `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(clean)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!res.ok) throw new Error(`fr_annuaire_http_${res.status}`)
    const data = await res.json() as Record<string, unknown>
    const results = Array.isArray(data.results) ? data.results : []
    const item = results.find(isRecord)
    if (!item) throw new Error('fr_annuaire_empty')
    const siege = isRecord(item.siege) ? item.siege : null
    return RegisterSnapshotSchema.parse({
      legalName: nonEmpty(item.nom_complet) ?? nonEmpty(item.nom_raison_sociale),
      companyStatus: nonEmpty(item.etat_administratif) === 'C' ? 'ceased' : 'active',
      registeredAddress: nonEmpty(siege?.adresse),
    })
  }
  if (registerCode === 'fi_prh_ytj') {
    const res = await opts.fetchFn(
      `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=${encodeURIComponent(id)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!res.ok) throw new Error(`fi_ytj_http_${res.status}`)
    const data = await res.json() as Record<string, unknown>
    const companies = Array.isArray(data.companies) ? data.companies : []
    const co = companies.find(isRecord)
    if (!co) throw new Error('fi_ytj_empty')
    const names = Array.isArray(co.names) ? co.names.filter(isRecord) : []
    const activeName = names.find(n => !n.endDate) ?? names[0]
    return RegisterSnapshotSchema.parse({
      legalName: nonEmpty(activeName?.name),
      companyStatus: co.endDate ? 'ceased' : 'active',
    })
  }
  throw new Error(`unsupported_live_register:${registerCode}`)
}

function diffSnapshots(before: RegisterSnapshot | null, after: RegisterSnapshot): RegisterDiffEntry[] {
  const diffs: RegisterDiffEntry[] = []
  for (const field of DIFF_FIELDS) {
    const nextVal = after[field]
    if (nextVal === undefined) continue
    const prevVal = before?.[field] ?? null
    const nextNorm = nextVal ?? null
    if (prevVal !== nextNorm) {
      diffs.push({ field, before: prevVal, after: nextNorm })
    }
  }
  return diffs
}

function classifyChange(diffs: readonly RegisterDiffEntry[]): RegisterChangeType {
  const fields = new Set(diffs.map(d => d.field))
  if (fields.has('accountsNextDue') || fields.has('confirmationNextDue')) return 'due_date_changed'
  if (fields.has('companyStatus')) return 'status_change'
  if (fields.has('vatNumber') || fields.has('vatStatus')) return 'vat_status_change'
  if (fields.has('officersSummary')) return 'officer_change'
  return 'profile_update'
}

export function computeNextReminderAt(dueDate: string, reminderDays: readonly number[], now: Date): Date | null {
  const dueMs = Date.parse(`${dueDate}T09:00:00.000Z`)
  if (!Number.isFinite(dueMs)) return null
  const unique = Array.from(new Set(reminderDays.filter(d => Number.isInteger(d) && d >= 0))).sort((a, b) => b - a)
  for (const d of unique) {
    const candidate = dueMs - d * DAY_MS
    if (candidate > now.getTime()) return new Date(candidate)
  }
  return null
}

function deriveStatus(current: string, dueDate: string, todayIso: string): string {
  if (current === 'submitted' || current === 'dismissed' || current === 'in_progress') return current
  const diff = Math.round((Date.parse(`${dueDate}T00:00:00.000Z`) - Date.parse(`${todayIso}T00:00:00.000Z`)) / DAY_MS)
  if (diff < 0) return 'overdue'
  return diff <= 14 ? 'due_soon' : 'upcoming'
}

async function applyDueDateFromRegister(
  tx: Prisma.TransactionClient,
  monitor: {
    organizationId: string
    teamId: string
    entityId: string
    registerName: string
    countryCode: string
  },
  category: 'annual_accounts' | 'confirmation_statement',
  dueDate: string,
  todayIso: string,
  now: Date,
): Promise<void> {
  const cc = monitor.countryCode.toLowerCase()
  const fallbackCode = category === 'annual_accounts' ? `${cc}_annual_accounts` : `${cc}_confirmation_statement`
  const existing = await tx.financeComplianceObligation.findFirst({
    where: {
      organizationId: monitor.organizationId,
      teamId: monitor.teamId,
      entityId: monitor.entityId,
      OR: [{ obligationCode: fallbackCode }, { category }],
      status: { notIn: ['submitted', 'dismissed'] },
    },
    orderBy: { dueDate: 'desc' },
  })
  const reminderDays = Array.isArray(existing?.reminderDaysBefore)
    ? (existing.reminderDaysBefore as number[])
    : [30, 14, 7, 1]
  const nextReminderAt = computeNextReminderAt(dueDate, reminderDays, now)
  const status = deriveStatus(existing?.status ?? 'upcoming', dueDate, todayIso)
  const patch = {
    dueDate,
    statutoryDueDate: dueDate,
    adjustedBy: 'register_sync',
    adjustmentReason: 'Updated from same-day national register sync',
    source: 'national_register',
    nextReminderAt,
    status,
  }
  if (existing) {
    await tx.financeComplianceObligation.update({ where: { id: existing.id }, data: patch })
    return
  }
  await tx.financeComplianceObligation.upsert({
    where: {
      entityId_obligationCode_periodKey: {
        entityId: monitor.entityId,
        obligationCode: fallbackCode,
        periodKey: dueDate.slice(0, 4),
      },
    },
    update: patch,
    create: {
      organizationId: monitor.organizationId,
      teamId: monitor.teamId,
      entityId: monitor.entityId,
      obligationCode: fallbackCode,
      periodKey: dueDate.slice(0, 4),
      title: category === 'annual_accounts'
        ? `${monitor.countryCode.toUpperCase()} Annual Accounts`
        : `${monitor.countryCode.toUpperCase()} Confirmation Statement`,
      category,
      exportFormat: 'portal',
      authority: monitor.registerName,
      cadence: 'annual',
      reminderDaysBefore: reminderDays,
      ...patch,
    },
  })
}

export async function sweepDueFinanceRegisterMonitors(
  prisma: PrismaClient,
  opts: FinanceRegisterSweepOptions = {},
): Promise<FinanceRegisterSweepResult> {
  const now = opts.now ?? new Date()
  const todayIso = todayIsoOf(now)
  const fetchFn = opts.fetchFn ?? safeFetch
  const limit = opts.limit ?? 25

  const monitors = await prisma.financeRegisterMonitor.findMany({
    where: { enabled: true, monitorMode: 'auto_api', registerCode: { in: [...LIVE_REGISTER_CODES] } },
    orderBy: [{ lastCheckedAt: 'asc' }, { createdAt: 'asc' }],
    take: limit,
  })

  const result: FinanceRegisterSweepResult = { checked: 0, changed: 0, remindersAdvanced: 0, errors: [] }

  for (const monitor of monitors) {
    const dueMs = monitor.pollIntervalHours * 3_600_000
    if (monitor.lastCheckedAt && now.getTime() - monitor.lastCheckedAt.getTime() < dueMs) continue
    result.checked += 1
    try {
      const nextSnapshot = await fetchLiveSnapshot(monitor.registerCode, monitor.externalCompanyId, {
        fetchFn,
        companiesHouseApiKey: opts.companiesHouseApiKey,
      })
      const parsedPrev = monitor.lastSnapshotJson
        ? RegisterSnapshotSchema.safeParse(monitor.lastSnapshotJson)
        : null
      const prevSnapshot = parsedPrev?.success ? parsedPrev.data : null
      const diffs = diffSnapshots(prevSnapshot, nextSnapshot)
      const merged: RegisterSnapshot = { ...(prevSnapshot ?? {}), ...nextSnapshot }
      await prisma.$transaction(async (tx) => {
        await tx.financeRegisterMonitor.update({
          where: { id: monitor.id },
          data: {
            lastCheckedAt: now,
            lastStatus: diffs.length > 0 ? 'changed' : 'ok',
            lastError: null,
            lastSnapshotJson: merged as Prisma.InputJsonValue,
            ...(diffs.length > 0 ? { lastChangedAt: now } : {}),
          },
        })
        if (diffs.length === 0) return
        result.changed += 1
        await tx.financeRegisterChangeEvent.create({
          data: {
            organizationId: monitor.organizationId,
            teamId: monitor.teamId,
            entityId: monitor.entityId,
            monitorId: monitor.id,
            registerCode: monitor.registerCode,
            changeType: classifyChange(diffs),
            summary: diffs.map(d => `${d.field} changed`).join('; '),
            diffJson: diffs as unknown as Prisma.InputJsonValue,
            appliedToEntity: true,
            detectedAt: now,
          },
        })
        const changedFields = new Set(diffs.map(d => d.field))
        const entityPatch: Prisma.FinanceEntityUpdateInput = {}
        if (changedFields.has('legalName') && nextSnapshot.legalName) entityPatch.legalName = nextSnapshot.legalName
        if (changedFields.has('vatNumber')) entityPatch.vatNumber = nextSnapshot.vatNumber ?? null
        if (changedFields.has('vatStatus') && nextSnapshot.vatStatus !== 'unknown') {
          entityPatch.vatRegistered = nextSnapshot.vatStatus === 'registered'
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
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      result.errors.push({ monitorId: monitor.id, error: message })
      await prisma.financeRegisterMonitor.update({
        where: { id: monitor.id },
        data: { lastCheckedAt: now, lastStatus: 'error', lastError: message.slice(0, 400) },
      })
    }
  }

  const dueObligations = await prisma.financeComplianceObligation.findMany({
    where: {
      status: { notIn: ['submitted', 'dismissed'] },
      nextReminderAt: { not: null, lte: now },
    },
    take: limit,
  })
  for (const ob of dueObligations) {
    const days = Array.isArray(ob.reminderDaysBefore) ? (ob.reminderDaysBefore as number[]) : [30, 14, 7, 1]
    await prisma.financeComplianceObligation.update({
      where: { id: ob.id },
      data: {
        status: deriveStatus(ob.status, ob.dueDate, todayIso),
        nextReminderAt: computeNextReminderAt(ob.dueDate, days, now),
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
  const timer = setInterval(tick, intervalMs)
  return () => clearInterval(timer)
}
