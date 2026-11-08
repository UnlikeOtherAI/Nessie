import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createReleaseNotesReader, type ReleaseNote } from '../../lib/admin-release-notes'

export const AdminReleaseNotes = ({ current, target }: { current?: string | null; target: string }) => {
  const { t } = useTranslation('nativeShell')
  const read = useMemo(() => createReleaseNotesReader(current, target), [current, target])
  const [page, setPage] = useState(0)
  const [notes, setNotes] = useState<ReleaseNote[]>([])
  const [state, setState] = useState({ loading: true, failed: false, available: true, hasMore: false })
  useEffect(() => {
    const controller = new AbortController()
    setState((previous) => ({ ...previous, loading: true, failed: false }))
    void read(controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setNotes((previous) => [...previous, ...result.notes])
      setState({ loading: false, failed: false, available: result.available, hasMore: result.hasMore })
    }).catch(() => {
      if (!controller.signal.aborted) setState((previous) => ({ ...previous, loading: false, failed: true }))
    })
    return () => { controller.abort() }
  }, [page, read])
  return <section aria-busy={state.loading} aria-label={t('adminUpdate.releaseNotes')} className="min-w-0">
    <h3 className="mb-2 text-base font-semibold">{t('adminUpdate.releaseNotes')}</h3>
    <p className="mb-4 text-xs text-[color:var(--tx3)]">{t('adminUpdate.notesEnglish')}</p>
    <div className="flex min-w-0 flex-col gap-5" lang="en">
      {notes.map((note) => <article className="min-w-0 break-words [overflow-wrap:anywhere]" key={note.id}>
        <h4 className="m-0 text-sm font-semibold">{note.title}</h4>
        <p className="mb-2 mt-1 text-xs text-[color:var(--tx3)]">
          <time dateTime={note.date}>{note.date}</time>
          {note.pullRequest ? <> · <a className="underline" href={'https://github.com/UnlikeOtherAI/Nessie/pull/' + note.pullRequest}
            rel="noreferrer" target="_blank">#{note.pullRequest}</a></> : null}
        </p>
        <ul className="m-0 list-disc space-y-1 pl-5 text-sm">
          {note.changes.map((change, index) => <li className="whitespace-pre-line" key={index}>{change}</li>)}
        </ul>
      </article>)}
    </div>
    {state.loading ? <p className="mt-4 text-sm" role="status">{t('adminUpdate.notesLoading')}</p> : null}
    {state.failed ? <p className="mt-4 text-sm text-[color:var(--danger)]" role="alert">{t('adminUpdate.notesFailed')}</p> : null}
    {!state.loading && !state.failed && !notes.length
      ? <p className="text-sm">{t(state.available ? 'adminUpdate.notesEmpty' : 'adminUpdate.notesUnavailable')}</p> : null}
    {!state.loading && (state.failed || state.hasMore) ? <button className="admin-button admin-button-secondary mt-4 min-h-11"
      style={{ minHeight: 44, minWidth: 44 }}
      onClick={() => { setPage((value) => value + 1) }} type="button">
      {t(state.failed ? 'adminUpdate.notesRetry' : 'adminUpdate.notesMore')}
    </button> : null}
  </section>
}
