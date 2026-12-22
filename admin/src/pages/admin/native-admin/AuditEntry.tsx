import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAuditEntry, type AuditEntry } from '../../../facades/audit/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { auditLogPath } from '../../../components/features/audit/audit-filters'
import { auditActionLabel } from '../../../components/features/audit/audit-words'
import { useAuditDetails } from '../../../components/features/audit/useAuditDetails'
import { actorKindWord } from '../../../components/shared/ActorName'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

export default function AuditEntryPage({ publish }: AdminPublisher) {
  const { t } = useTranslation('operations')
  const { t: common } = useTranslation('common')
  const entryId = useLocation().pathname.split('/').at(-1)
  const permitted = useIsOrganizationAdmin()
  const query = useAuditEntry(entryId, permitted)
  const { state } = useAdminList()
  const pending = state(query, t('audit.entryLoadFailed'))
  if (permitted && !pending && query.data && query.data.id === entryId) {
    return <RecordDetails publish={publish} entry={query.data} />
  }
  const message = permitted ? t('audit.entryLoadFailed') : common('adminAccessRequired')
  return <AdminContent title={t('audit.entry')} publish={publish}
    items={(permitted && pending) || [{ id: 'access', kind: 'empty', label: message }]} />
}

function RecordDetails({ publish, entry }: AdminPublisher & { entry: AuditEntry }) {
  const { t: common } = useTranslation('common')
  const { t, actor, facts, technical, metadata } = useAuditDetails(entry, true)
  const open = useOpenRoute()
  const action = auditActionLabel(entry.action)
  const items: AdminItem[] = [{ id: 'facts', kind: 'row', label: t('audit.whatHappened') }]
  const pair = (id: string, label: string, value: string) => items.push({
    id, kind: 'code', label, value, copy: common('copy'), copied: common('copied'),
  })
  facts.forEach(({ label, value }, index) => items.push({
    kind: 'row', id: 'fact-' + index, label,
    detail: typeof value === 'string' ? value : value.name + ' · ' + actorKindWord(value.kind, common),
  }))
  if (metadata.length) items.push({ id: 'metadata', kind: 'row', label: t('audit.details') })
  for (const [key, value] of metadata) pair('meta-' + key, key,
    typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  items.push({ id: 'record', kind: 'row', label: t('audit.theRecord') })
  technical.forEach(({ label, value }, index) => pair('record-' + index, label, value))
  items.push(
    { id: 'related', kind: 'row', label: t('audit.related') },
    { id: 'actor', kind: 'row', label: t('audit.everythingNameDid', { name: actor.name }),
      run: () => void open(auditLogPath({ actor: entry.actorId })) },
    { id: 'action', kind: 'row', label: t('audit.everyActionEntry', { action }),
      run: () => void open(auditLogPath({ action: entry.action })) },
  )
  return <AdminContent title={action} publish={publish} items={items} />
}
