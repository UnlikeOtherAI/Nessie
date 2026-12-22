import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReleaseNote } from '../../../lib/admin-release-notes'
import { runInAdmittedTeamContent } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { ReleaseNotesList } from '../../shared/AdminReleaseNotes'

type Page = { notes: ReleaseNote[]; before: string | null }

// Keep private bodies only in the mounted reader, never in the public archive
// or the query cache. NewsReader remounts it on a change of admitted context.
export const InternalReleaseNotes = () => {
  const api = useApiClient()
  const content = useTeamContentContext()
  const { t } = useTranslation('nativeShell')
  const read = useMemo(() => {
    let before: string | null = null
    return async (signal: AbortSignal) => {
      const query = before ? '?before=' + encodeURIComponent(before) : ''
      const result = await runInAdmittedTeamContent(content,
        () => api.get<Page>('/api/v1/billing-platform/news/internal-release-notes' + query))
      signal.throwIfAborted()
      before = result.before
      return { available: true, notes: result.notes, hasMore: Boolean(before) }
    }
  }, [api, content])
  return <div className="mx-auto w-full max-w-2xl px-[var(--page-gutter)] py-5">
    <p className="mb-3 text-xs text-[color:var(--tx3)]">{t('adminUpdate.internalAudience')}</p>
    <ReleaseNotesList read={read} inHistory />
  </div>
}
