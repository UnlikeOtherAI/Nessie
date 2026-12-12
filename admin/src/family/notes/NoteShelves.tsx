import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'

import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { matchesNoteSearch, type NoteShelf, type ShelfNote } from './note-model'

const SHELVES: readonly NoteShelf[] = ['family', 'mine']

/** When a note last changed: the time today, the day this week, the date before that. */
const useChangedLabel = () => {
  const { i18n, t } = useTranslation('family-notes')
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' })
    const day = new Intl.DateTimeFormat(i18n.language, { weekday: 'long' })
    const date = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })
    return (iso: string, now = new Date()): string => {
      const when = new Date(iso)
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
      if (when.getTime() >= startOfToday) return t('changed.today', { time: time.format(when) })
      if (when.getTime() >= startOfToday - 6 * 86_400_000) return t('changed.day', { day: day.format(when) })
      return t('changed.date', { date: date.format(when) })
    }
  }, [i18n.language, t])
}

/**
 * The two shelves: Family notes, then My notes, each newest first, with one
 * search field over both. New note asks only which shelf.
 */
export const NoteShelves = ({ activePageId, onNew, onOpen, shelves }: {
  activePageId: string | null
  onNew: () => void
  onOpen: (note: ShelfNote) => void
  shelves: Record<NoteShelf, ShelfNote[]>
}) => {
  const { t } = useTranslation('family-notes')
  const [query, setQuery] = useState('')
  const changed = useChangedLabel()
  const searching = query.trim().length > 0

  return (
    <div className="family-page fnote-shelves">
      <ScreenHeader
        actions={[{
          collapse: 'never', icon: 'plus', id: 'family-new-note', label: t('newNote'),
          onSelect: onNew, primary: true, priority: 0,
        }]}
        title={t('title')}
      />
      <div className="family-page-body">
        <label className="fnote-search">
          <FontAwesomeIcon aria-hidden="true" icon={faMagnifyingGlass} />
          <input
            aria-label={t('search.label')}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('search.placeholder')}
            type="search"
            value={query}
          />
        </label>
        {SHELVES.map((shelf) => {
          const notes = shelves[shelf].filter((note) => matchesNoteSearch(note, query))
          return (
            <section aria-labelledby={`fnote-shelf-${shelf}`} className="fnote-shelf" key={shelf}>
              <h2 className="fnote-shelf-title" id={`fnote-shelf-${shelf}`}>{t(`shelf.${shelf}.title`)}</h2>
              <p className="fnote-shelf-who">{t(`shelf.${shelf}.who`)}</p>
              {notes.length === 0 ? (
                <p className="fnote-shelf-empty">
                  {searching ? t('search.none') : t(`shelf.${shelf}.empty`)}
                </p>
              ) : (
                <ul className="fnote-cards">
                  {notes.map((note) => (
                    <li key={note.id}>
                      <button
                        aria-current={note.id === activePageId ? 'page' : undefined}
                        className="fnote-card"
                        onClick={() => onOpen(note)}
                        type="button"
                      >
                        <span className="fnote-card-title">{note.title}</span>
                        {note.line ? <span className="fnote-card-line">{note.line}</span> : null}
                        <span className="fnote-card-when">{changed(note.updatedAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
