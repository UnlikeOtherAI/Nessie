import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { teamCalendarKeys } from '../../facades/team-calendar/keys'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFamilyLists } from '../lists/useFamilyLists'
import { FamilyButton, FamilyCard, FamilyPage } from '../shell'
import { AddToCalendarDialog } from './AddToCalendarDialog'
import type { EntryPerson } from './CalendarEntry'
import { DayView } from './DayView'
import { PeopleCard } from './PeopleCard'
import { WeekGrid } from './WeekGrid'
import { YourCalendarCard } from './YourCalendarCard'
import { addDays, dayKey, entryPeopleOf, layoutWeek, personColours, startOfWeek, weekDays } from './week'
import './family-calendar.css'

/**
 * Everyone's week on one page: each person's connected calendar as far as
 * they show the family, and the family's dated items. Seven columns on a wide
 * screen; one day under a strip of the week on a phone.
 */
export const FamilyCalendarPage = () => {
  const { t, i18n } = useTranslation('family-calendar')
  const { me } = useAuthSession()
  const queryClient = useQueryClient()
  const phone = useNavigationLayout() === 'single'
  const teamId = me?.context.teamId ?? null
  const todayKey = dayKey(new Date())
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [selectedIndex, setSelectedIndex] = useState(() => (new Date().getDay() + 6) % 7)
  const [adding, setAdding] = useState(false)
  const { toDo } = useFamilyLists()

  const days = useMemo(() => weekDays(weekStart), [weekStart])
  const from = weekStart.toISOString()
  const to = addDays(weekStart, 7).toISOString()
  const week = useTeamCalendarWeek(teamId, from, to)
  const people = useMemo(() => week.data?.people ?? [], [week.data])
  const colours = useMemo(() => personColours(people), [people])
  const entryPeople = useMemo<Map<string, EntryPerson>>(() => entryPeopleOf(people), [people])
  const laidOut = useMemo(() => layoutWeek(week.data, days), [week.data, days])

  const locale = i18n.language
  const formats = useMemo(() => ({
    column: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
    day: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    range: new Intl.DateTimeFormat(locale, { day: 'numeric', month: phone ? 'short' : 'long' }),
    strip: {
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
      date: new Intl.DateTimeFormat(locale, { day: 'numeric' }),
    },
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
  }), [locale, phone])

  const isThisWeek = dayKey(weekStart) === dayKey(startOfWeek(new Date()))
  const selectedKey = dayKey(days[selectedIndex] ?? days[0]!)
  const moveWeek = (offset: number) => setWeekStart((current) => addDays(current, offset * 7))
  const self = people.find((person) => person.self)
  const rangeLabel = t('range', { start: formats.range.format(days[0]!), end: formats.range.format(days[6]!) })

  return (
    <FamilyPage
      actions={[{ icon: 'plus', id: 'family-calendar-add', label: t('add.open'), onSelect: () => setAdding(true), primary: true, priority: 100 }]}
      title={t('title')}
    >
      <div className="fcal-toolbar">
        <FamilyButton aria-label={t('previousWeek')} className="fcal-arrow" onClick={() => moveWeek(-1)} tone="quiet">‹</FamilyButton>
        <p aria-live="polite" className="fcal-range">{rangeLabel}</p>
        <FamilyButton aria-label={t('nextWeek')} className="fcal-arrow" onClick={() => moveWeek(1)} tone="quiet">›</FamilyButton>
        {isThisWeek ? null : (
          <FamilyButton
            className="fcal-today-button"
            onClick={() => {
              setWeekStart(startOfWeek(new Date()))
              setSelectedIndex((new Date().getDay() + 6) % 7)
            }}
            tone="quiet"
          >
            {t('thisWeek')}
          </FamilyButton>
        )}
      </div>

      {week.isError && !week.data ? (
        <FamilyCard>
          <p className="fcal-quiet">{t('weekError')}</p>
          <FamilyButton onClick={() => void week.refetch()} tone="quiet">{t('tryAgain')}</FamilyButton>
        </FamilyCard>
      ) : week.isLoading && !week.data ? (
        <FamilyCard><p className="fcal-quiet">{t('weekLoading')}</p></FamilyCard>
      ) : phone ? (
        <DayView
          dayFormat={formats.day}
          days={laidOut}
          onSelect={(key) => setSelectedIndex(Math.max(0, laidOut.findIndex((day) => day.key === key)))}
          people={entryPeople}
          selectedKey={selectedKey}
          stripFormat={formats.strip}
          timeFormat={formats.time}
          todayKey={todayKey}
        />
      ) : (
        <WeekGrid
          dayFormat={formats.column}
          days={laidOut}
          people={entryPeople}
          timeFormat={formats.time}
          todayKey={todayKey}
        />
      )}

      {week.data ? (
        <div className="fcal-cards">
          <PeopleCard colours={colours} people={people} />
          <YourCalendarCard self={self} />
        </div>
      ) : null}

      {adding ? (
        <AddToCalendarDialog
          defaultDay={phone || !isThisWeek ? selectedKey : todayKey}
          onAdded={() => {
            setAdding(false)
            void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all })
          }}
          onClose={() => setAdding(false)}
          open
          people={people}
          toDo={toDo}
        />
      ) : null}
    </FamilyPage>
  )
}
