import { useTranslation } from 'react-i18next'
import { auditEntryPath } from '../../../components/features/audit/AuditEventList'
import { OUTCOME_ITEMS, useAuditChoices } from '../../../components/features/audit/AuditFilters'
import {
  auditWhereValue, hasAuditFilters, withAuditFilter, withAuditWhere, withoutAuditFilters,
} from '../../../components/features/audit/audit-filters'
import { auditActionLabel, auditOutcome } from '../../../components/features/audit/audit-words'
import { auditVerificationSentence } from '../../../components/features/audit/audit-verification'
import { shortId } from '../../../components/shared/ActorName'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuditPage } from '../../AuditLogPage'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

function calendarDay(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-')
}

function useAuditFilters(model: ReturnType<typeof useAuditPage>) {
  const { t, filters, rewrite, outcome, setOutcome, isOrganizationAdmin } = model
  const { teams, projects, actorOptions, actionOptions, resolveActor } = useAuditChoices(filters, isOrganizationAdmin)
  const items: AdminItem[] = [{
    id: 'outcome', kind: 'chips', label: t('audit.outcomeLabel'), selected: outcome,
    choices: OUTCOME_ITEMS.map(({ key, value }) => ({ id: value, label: t('audit.' + key), run: () => setOutcome(value) })),
  }]
  for (const name of ['actor', 'action'] as const) {
    const actor = name === 'actor'
    const options = [{ value: '', label: t(actor ? 'audit.anyone' : 'audit.anyAction') },
      ...(actor ? actorOptions : actionOptions)]
    items.push({ id: name, kind: 'select', label: t(actor ? 'audit.who' : 'audit.what'), selected: filters[name],
      choices: options.map(({ label, value }) => ({ id: value, label,
        run: () => rewrite(current => withAuditFilter(current, name, value)) })) })
  }
  const places = [
    { id: '', label: t('audit.anywhere') },
    ...(teams.data ?? []).map(team => ({ id: 'team:' + team.id, label: t('audit.teams') + ' · ' + team.name })),
    ...(projects.data ?? []).map(project => ({ id: 'project:' + project.id, label: t('audit.projects') + ' · ' + project.name })),
  ]
  items.push({ id: 'where', kind: 'select', label: t('audit.where'), selected: auditWhereValue(filters),
    choices: places.map(({ id, label }) => ({ id, label,
      run: () => rewrite(current => withAuditWhere(current, id)) })) })
  for (const name of ['from', 'to'] as const) {
    const date = filters[name]
    const label = t('audit.' + name)
    const update = (ms: number) => {
      const day = calendarDay(new Date(ms))
      const value = name === 'from' && filters.to && filters.to < day ? filters.to
        : name === 'to' && filters.from > day ? filters.from : day
      rewrite(current => withAuditFilter(current, name, value))
    }
    items.push({ id: 'enable-' + name, kind: 'switchRow', label, checked: Boolean(date),
      run: () => date ? rewrite(current => withAuditFilter(current, name, '')) : update(Date.now()) })
    if (date) items.push({ id: name, kind: 'clock', dateOnly: true, label,
      value: String(new Date(date + 'T12:00:00').getTime()), run: update })
  }
  if (hasAuditFilters(filters)) items.push({ id: 'clear', kind: 'button', label: t('audit.clearFilters'),
    run: () => rewrite(withoutAuditFilters) })
  return { items, resolveActor }
}

export function SecurityAudit({ frame }: { frame: AccountFrame }) {
  const model = useAuditPage()
  const { t, filters, rows, verification, verifyRequested, verify, exportTrail, exporting, exportError } = model
  const { i18n } = useTranslation()
  const { state, footer } = useAdminList()
  const navigate = useOpenRoute()
  const { items: controls, resolveActor } = useAuditFilters(model)
  const items: AdminItem[] = [...frame.items, ...controls,
    { id: 'verify', kind: 'button', label: t(verification.isFetching ? 'audit.verifying' : 'audit.verifyIntegrity'),
      disabled: verification.isFetching, run: verify },
    { id: 'export', kind: 'button', label: t(exporting ? 'audit.exporting' : 'audit.export'),
      disabled: exporting, run: () => void exportTrail() }]
  if (exportError) items.push({ id: 'export-error', kind: 'notice', tone: 'danger', label: exportError })
  if (verifyRequested) {
    if (verification.isFetching) items.push({ id: 'checking', kind: 'loading', label: t('audit.checkingIntegrity') })
    else if (verification.isError) items.push({ id: 'issue', kind: 'notice', tone: 'danger', label: t('audit.integrityError') })
    else if (verification.data) {
      const { text, detail, tone, brokenEntryId } = auditVerificationSentence(verification.data)
      items.push({ id: 'result', kind: 'notice', label: [text, detail].filter(Boolean).join('\n'),
        tone: tone === 'info' ? undefined : tone })
      if (brokenEntryId) items.push({ id: 'broken', kind: 'button', label: t('audit.openEntry'),
        run: () => void navigate(auditEntryPath(brokenEntryId)) })
    }
  }
  const pending = state(rows.query, t('audit.loadFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (!rows.items.length) items.push({ id: 'empty', kind: 'empty',
    label: t(hasAuditFilters(filters) ? 'audit.nothingMatches' : 'audit.nothingRecorded') })
  for (const entry of rows.items) {
    const actor = resolveActor(entry.actorType, entry.actorId).name
    const target = entry.resourceType + (entry.resourceId ? ':' + shortId(entry.resourceId) : '')
    items.push({ id: 'event-' + entry.id, kind: 'row', label: auditActionLabel(entry.action), detail: actor + ' → ' + target,
      meta: auditOutcome(entry.outcome).label + ' · ' + new Date(entry.createdAt).toLocaleString(i18n.language),
      run: () => void navigate(auditEntryPath(entry.id)) })
  }
  return <AdminContent {...frame} items={[...items, ...footer(rows, true)]} />
}
