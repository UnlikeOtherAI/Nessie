import { useEffect, useMemo, useRef, useState } from 'react'
import type { TeamCalendarRosterPerson } from '@nessie/schemas'
import { ChevronDown, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { userDisplayLabel } from '../../../lib/user-display-label'
import { Popover } from '../../overlays/Popover'
import { Checkbox } from '../../primitives/Checkbox'
import type { PersonColour } from './days'

/**
 * Whose rows the calendar shows: everybody on the team, or the people ticked.
 * The selection is the page's address (`?people=`), so this control only
 * reports a change. A tick is shown at once and the address follows a moment
 * later; what is kept here is that one change until it arrives, and whether
 * the list is open.
 */
export const PeopleFilter = ({ roster, colours, selected, onChange }: {
  roster: readonly TeamCalendarRosterPerson[]
  colours: ReadonlyMap<string, PersonColour>
  /** The ticked people; null is everyone. */
  selected: readonly string[] | null
  onChange: (next: string[] | null) => void
}) => {
  const { t } = useTranslation('teamCalendar')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  // The change just made, until the address holds it.
  const [pending, setPending] = useState<{ selected: readonly string[] | null } | null>(null)
  useEffect(() => setPending(null), [selected])
  const current = pending ? pending.selected : selected
  const apply = (next: string[] | null) => {
    setPending({ selected: next })
    onChange(next)
  }
  const rosterIds = useMemo(() => roster.map((person) => person.userId), [roster])
  const ticked = useMemo(() => new Set(current ?? rosterIds), [current, rosterIds])
  const nameOf = (person: TeamCalendarRosterPerson) =>
    person.self ? t('you') : userDisplayLabel(person.displayName)
  const term = query.trim().toLocaleLowerCase()
  const shown = term
    ? roster.filter((person) => nameOf(person).toLocaleLowerCase().includes(term))
    : roster
  const count = roster.filter((person) => ticked.has(person.userId)).length

  const toggle = (userId: string, checked: boolean) => {
    const next = rosterIds.filter((id) => (id === userId ? checked : ticked.has(id)))
    // Everybody ticked is "everyone": no list in the address, and a newcomer is shown too.
    apply(next.length === rosterIds.length ? null : next)
  }

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        className="admin-button admin-button-secondary tcal-filter-button"
        data-narrowed={current ? '' : undefined}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        ref={triggerRef}
        type="button"
      >
        <Users aria-hidden="true" size={16} strokeWidth={1.8} />
        <span>{current ? t('people.some', { count, total: roster.length }) : t('people.everyone')}</span>
        <ChevronDown aria-hidden="true" size={14} strokeWidth={1.8} />
      </button>
      <Popover
        anchorRef={triggerRef}
        className="tcal-filter-panel rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={t('people.label')}
        onClose={() => { setOpen(false); setQuery('') }}
        open={open}
      >
        {roster.length > 8 ? (
          <input
            aria-label={t('people.search')}
            className="admin-input tcal-filter-search"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('people.search')}
            type="search"
            value={query}
          />
        ) : null}
        <ul className="tcal-filter-list">
          {shown.map((person) => (
            <li className="tcal-filter-person" data-person-colour={colours.get(person.userId)} key={person.userId}>
              <span aria-hidden="true" className="tcal-swatch" />
              <Checkbox
                checked={ticked.has(person.userId)}
                // The last person stays: a calendar of nobody answers no question.
                disabled={count === 1 && ticked.has(person.userId)}
                label={nameOf(person)}
                onChange={(checked) => toggle(person.userId, checked)}
              />
            </li>
          ))}
          {shown.length === 0 ? <li className="tcal-filter-empty">{t('people.noMatch')}</li> : null}
        </ul>
        {current ? (
          <button className="admin-button tcal-filter-reset" onClick={() => apply(null)} type="button">
            {t('people.showEveryone')}
          </button>
        ) : null}
      </Popover>
    </>
  )
}
