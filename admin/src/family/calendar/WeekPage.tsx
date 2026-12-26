import { useEffect, useMemo, useState } from 'react'
import type { NessieCalendarEvent } from '@nessie/schemas'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FamNotice } from '@nessie/family-ui'

import { QueryState } from '../../components/shared/QueryState'
import {
  addDays, DAY_MS, dayKey, dayOfKey, startOfDay, weekDays,
} from '../../components/features/team-calendar/days'
import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { useNessieCalendarActions } from '../../facades/team-calendar/nessie-calendars'
import { claimError } from '../../lib/claimed-errors'
import { activeTeam } from '../../lib/teams'
import { useMobileLayout } from '../../navigation/mobile-shell'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { showsOwnConnections } from '../me/viewer'
import { FamilyButton, FamilyPage } from '../shell'
import { CalendarSettings } from './CalendarSettings'
import { EntryDialog, type EntryTarget } from './EntryDialog'
import { EventFactsDialog } from './EventFactsDialog'
import { Freshness } from './Freshness'
import { HoursView } from './HoursView'
import { firstName } from './names'
import { useKeepFresh } from './useKeepFresh'
import { WeekStrip } from './WeekStrip'
import { WhoseWeek } from './WhoseWeek'
import {
  coverageOf, dayFor, familyCalendarOf, familyPeopleOf, layoutWeek, rangeStartFor, type WeekEntry,
} from './week'
import './family-calendar.css'

/** `?new=YYYY-MM-DD` opens a new entry on that day: Home's "Add" on Today, a link, a page tool. */
const NEW_ENTRY_PARAM = 'new'

const daysBetween = (from: Date, to: Date): number => Math.round((to.getTime() - from.getTime()) / DAY_MS)

/**
 * The family's next seven days on one page (docs/plans/2026-12-22-family-redesign/calendar.md):
 * the family's own calendar, each person's connected calendar as far as they
 * show the family, and the family's dated to-dos, from today, against the
 * clock. A phone shows one day and a strip of the seven to choose from; a
 * larger screen shows the seven beside each other. Then whose week, and a line
 * that says when it was last checked and what it covers. A child's page is "My week": what is
 * theirs and the whole family's, with nobody else to choose.
 */
export const WeekPage = ({ child }: { child: boolean }) => {
  const { t, i18n } = useTranslation('family-calendar')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? null
  const now = useKeepFresh()
  const todayKey = dayKey(now)
  const [params, setParams] = useSearchParams()
  const asked = dayOfKey(params.get(NEW_ENTRY_PARAM) ?? '')
  // How far the seven days on screen start from today; 0 is "from today".
  const [offset, setOffset] = useState(() => {
    const today = startOfDay(new Date())
    return daysBetween(today, rangeStartFor(today, asked ?? today))
  })
  // Whose week: never remembered, so the page always opens on everyone.
  const [chosen, setChosen] = useState<string | null>(null)
  const [target, setTarget] = useState<EntryTarget | null>(() => (asked ? { day: dayKey(asked), kind: 'new' } : null))
  const [facts, setFacts] = useState<WeekEntry | null>(null)
  const [added, setAdded] = useState<NessieCalendarEvent | null>(null)
  // The day in hand, by its place among the seven: a phone shows it alone, a week draws it wider.
  const [place, setPlace] = useState(0)
  const oneDay = useMobileLayout()
  const { removeEvent } = useNessieCalendarActions()

  const start = useMemo(() => addDays(dayOfKey(todayKey)!, offset), [offset, todayKey])
  const days = useMemo(() => weekDays(start), [start])
  const week = useTeamCalendarWeek(teamId, start.toISOString(), addDays(start, 7).toISOString())
  // Another week is being read: the one on screen is the last one's, and says nothing about these days.
  const settled = week.data && !week.isPlaceholderData ? week.data : undefined
  const roster = useMemo(() => (settled?.roster.length ? settled.roster : settled?.people ?? []), [settled])
  const people = useMemo(() => familyPeopleOf(roster), [roster])
  const self = settled?.people.find((person) => person.self)
  const selfId = roster.find((person) => person.self)?.userId ?? me?.user.id ?? null
  const who = child ? selfId : chosen
  const laidOut = useMemo(() => layoutWeek(settled, days).map((day) => dayFor(day, who)), [days, settled, who])
  const chosenDay = laidOut[place]!
  const coverage = useMemo(() => coverageOf(settled), [settled])

  const locale = i18n.language
  const formats = useMemo(() => ({
    day: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }),
    range: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
    strip: {
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
      date: new Intl.DateTimeFormat(locale, { day: 'numeric' }),
    },
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
  }), [locale])

  const addedKey = added ? `entry:${added.id}` : null
  // "Added" and its mark stay until the next press anywhere else.
  useEffect(() => {
    if (!added) return undefined
    const clear = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('.fcal-added')) return
      setAdded(null)
    }
    document.addEventListener('click', clear)
    return () => document.removeEventListener('click', clear)
  }, [added])

  const open = (entry: WeekEntry) => {
    if (entry.source) setTarget({ calendar: entry.source.calendar, event: entry.source.event, kind: 'existing' })
    else setFacts(entry)
  }
  const move = (next: number) => { setOffset(next); setPlace(0) }
  const add = (day: string) => setTarget({ day, kind: 'new', person: who })
  const close = () => {
    setTarget(null)
    // The address stops asking for a new entry, so Back does not open it again.
    if (params.has(NEW_ENTRY_PARAM)) {
      const next = new URLSearchParams(params)
      next.delete(NEW_ENTRY_PARAM)
      setParams(next, { replace: true })
    }
  }
  const saved = (event: NessieCalendarEvent, isNew: boolean) => {
    close()
    if (!isNew) return
    // The seven days move only when the new entry is outside them.
    const day = startOfDay(new Date(event.start))
    const from = rangeStartFor(start, day)
    setOffset(daysBetween(dayOfKey(todayKey)!, from))
    setPlace(daysBetween(from, day))
    // The chosen face stays unless it would hide what was just added.
    if (chosen && !event.everyone && !event.attendees.includes(chosen)) setChosen(null)
    setAdded(event)
  }
  const undo = async () => {
    if (!added) return
    try {
      await removeEvent.mutateAsync(added.id)
      setAdded(null)
    } catch (failure) {
      claimError(failure)
    }
  }

  const chosenPerson = !child && chosen ? roster.find((person) => person.userId === chosen) : undefined
  const title = child ? t('myWeek')
    : !chosenPerson ? t('title')
      : chosenPerson.self ? t('whose.headingYou') : t('whose.heading', { name: firstName(chosenPerson.displayName) })
  const rangeLabel = t('range', { start: formats.range.format(days[0]!), end: formats.range.format(days[6]!) })

  return (
    <FamilyPage
      actions={[{
        icon: 'plus', id: 'family-calendar-add', label: t('entry.open'), primary: true, priority: 100,
        onSelect: () => add(chosenDay.key),
      }]}
      title={title}
    >
      <div className="fcal" data-view={child ? 'child' : 'grown-up'}>
        <div className="fcal-layout">
          {child || roster.length < 2 ? null : (
            <div className="fcal-whose">
              <WhoseWeek chosen={chosen} colours={people} onChoose={setChosen} people={roster} />
            </div>
          )}
          <WeekStrip
            chosen={oneDay ? chosenDay.key : undefined}
            dayFormat={formats.day}
            days={laidOut}
            onChoose={(key) => setPlace(laidOut.findIndex((day) => day.key === key))}
            onJump={(day) => move(daysBetween(dayOfKey(todayKey)!, day))}
            onMove={(by) => move(offset + by * 7)}
            onToday={offset === 0 && place === 0 ? undefined : () => move(0)}
            people={people}
            rangeLabel={rangeLabel}
            stripFormat={formats.strip}
            todayKey={todayKey}
          />
          {added ? (
            <div className="fcal-added" data-testid="fcal-added">
              <FamNotice role="status" tone="good" action={(
                <FamilyButton data-testid="fcal-undo" disabled={removeEvent.isPending} onClick={() => void undo()}
                  size="compact" tone="quiet">
                  {t('undo')}
                </FamilyButton>
              )}>
                {t('added', { day: formats.day.format(new Date(added.start)) })}
              </FamNotice>
            </div>
          ) : null}
          <div className="fcal-list">
            <QueryState
              errorLabel={t('weekError')}
              loadingLabel={t('weekLoading')}
              query={{
                isError: week.isError && !settled, isLoading: !settled && !week.isError, refetch: week.refetch,
              }}
            >
              {() => (
                <HoursView
                  child={child}
                  days={oneDay ? [chosenDay] : laidOut}
                  formats={formats}
                  markedKey={addedKey}
                  now={now}
                  onAdd={add}
                  onOpen={open}
                  people={people}
                  selfId={selfId}
                  todayKey={todayKey}
                  who={who}
                  wide={chosenDay.key}
                />
              )}
            </QueryState>
          </div>
          <aside className="fcal-foot">
            {settled ? (
              <Freshness
                checkedAt={week.dataUpdatedAt}
                checking={week.isFetching}
                connected={coverage.connected}
                failed={week.isError}
                failing={coverage.failing}
                onRetry={() => void week.refetch()}
                timeFormat={formats.time}
              />
            ) : null}
            {showsOwnConnections(me) && settled ? <CalendarSettings self={self} /> : null}
          </aside>
        </div>
      </div>

      {target ? (
        <EntryDialog
          child={child}
          familyCalendar={familyCalendarOf(settled)}
          familyName={activeTeam(me)?.label ?? t('title')}
          onClose={close}
          onSaved={saved}
          people={roster}
          selfId={selfId}
          target={target}
        />
      ) : null}
      {facts ? (
        <EventFactsDialog entry={facts} formats={formats} onClose={() => setFacts(null)} people={people} />
      ) : null}
    </FamilyPage>
  )
}
