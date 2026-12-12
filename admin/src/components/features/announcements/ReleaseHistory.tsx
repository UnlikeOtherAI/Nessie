import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { announcementKeys } from '../../../facades/announcements/keys'
import { readAdminReleaseHistory, type PublishedAdminRelease } from '../../../lib/admin-release-notes'
import { Skeleton } from '../../primitives/Skeleton'
import { AdminReleaseNotes } from '../../shared/AdminReleaseNotes'

const PAGE_SIZE = 10

const Release = ({ release, previous }: { release: PublishedAdminRelease; previous?: string }) => {
  const [open, setOpen] = useState(false)

  const summaryClass = 'flex min-h-11 cursor-pointer list-none items-center gap-3 rounded px-2 text-sm font-semibold'
  return <details className="group" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className={summaryClass + ' hover:bg-[color:var(--overlay)] [&::-webkit-details-marker]:hidden'}>
      <FontAwesomeIcon aria-hidden="true" className="text-xs text-[color:var(--tx3)] group-open:rotate-90"
        icon={faChevronRight} />
      <bdi>{release.releaseVersion}</bdi>
    </summary>
    {open ? <div className="px-6 pb-5 pt-2">
      <AdminReleaseNotes current={previous} inHistory key={previous ?? ''} target={release.version} />
    </div> : null}
  </details>
}

export const ReleaseHistory = () => {
  const { t } = useTranslation('nativeShell')
  const [shown, setShown] = useState(PAGE_SIZE)
  const history = useQuery({
    queryKey: announcementKeys.releaseHistory,
    queryFn: ({ signal }) => readAdminReleaseHistory(signal),
    retry: false,
  })
  const releases = history.data ?? []

  return <div className="mx-auto w-full max-w-2xl px-[var(--page-gutter)] py-5" aria-busy={history.isFetching}>
    {history.isPending ? <Skeleton label={t('adminUpdate.notesLoading')} variant="feed" /> : null}
    {history.isError ? <>
      <p className="text-sm text-[color:var(--danger)]" role="alert">{t('adminUpdate.notesFailed')}</p>
      <button className="admin-button admin-button-secondary mt-4 min-h-11" disabled={history.isFetching}
        onClick={() => void history.refetch()} type="button">{t('adminUpdate.notesRetry')}</button>
    </> : null}
    {history.data?.length === 0 && !history.isError
      ? <p className="text-sm text-[color:var(--tx3)]">{t('adminUpdate.historyEmpty')}</p> : null}
    {releases.length ? <>
      <p className="mb-3 text-xs text-[color:var(--tx3)]">{t('adminUpdate.notesEnglish')}</p>
      <ol className="divide-y divide-[color:var(--sep)]">
        {releases.slice(0, shown).map((release, index) =>
          <li key={release.version}><Release previous={releases[index + 1]?.version} release={release} /></li>,
        )}
      </ol>
      {shown < releases.length ? <button className="admin-button admin-button-secondary mt-4 min-h-11"
        onClick={() => setShown((count) => count + PAGE_SIZE)} type="button">{t('adminUpdate.notesMore')}</button> : null}
    </> : null}
  </div>
}
