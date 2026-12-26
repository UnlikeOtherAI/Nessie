import { KNOWLEDGE_ICONS, KnowledgeGlyph } from './knowledge-icons'
import { isAdminRole } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useStorageUsage } from '../../../facades/knowledge/file-hooks'
import { formatBytes } from '../../../lib/upload-xhr'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

// Compact organization storage usage indicator for admins in the KB header.
// Non-admins see upload warnings through the coarse `/storage-capacity` band
// instead of organization-wide byte totals.
export const StorageUsageMeter = () => {
  const { t } = useTranslation('knowledgeContent')
  const { me } = useAuthSession()
  const isAdmin = me?.user.roleIds.some(isAdminRole) ?? false
  const { data } = useStorageUsage('organization', undefined, { enabled: isAdmin })
  if (!isAdmin || !data) return null

  const used = Number(data.usedBytes)
  const limit = data.limitBytes ? Number(data.limitBytes) : null
  const pct = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null
  const near = pct != null && pct >= 90

  return (
    <span
      className="flex items-center gap-2 text-[11px] text-[color:var(--tx3)]"
      title={t('organizationStorageUsed')}
    >
      <KnowledgeGlyph className="h-3 w-3" icon={KNOWLEDGE_ICONS.database} />
      <span className={near ? 'text-[color:var(--danger-text)]' : undefined}>
        {formatBytes(used)}
        {limit != null ? ` / ${formatBytes(limit)}` : ''}
      </span>
      {pct != null ? (
        <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-[color:var(--overlay)] sm:block">
          <span
            className="block h-full rounded-full"
            style={{ width: `${pct}%`, background: near ? 'var(--danger)' : 'var(--accent)' }}
          />
        </span>
      ) : null}
    </span>
  )
}
