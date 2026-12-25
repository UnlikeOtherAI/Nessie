import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { QueryState } from '../../components/shared/QueryState'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { addDays, dayKey, dayOfKey } from '../../components/features/team-calendar/days'
import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFamilyChats } from '../chat/useFamilyChats'
import { FamilyButton, FamilyEmptyState, FamilyPage } from '../shell'
import { EntryFace, entryFaces } from './CalendarEntry'
import { useKeepFresh } from './useKeepFresh'
import { useReadAloud } from './useReadAloud'
import { firstName } from './WhoseWeek'
import { dayFor, dayPartOf, familyPeopleOf, layoutWeek, youngMoments, type YoungMoment } from './week'
import './family-calendar.css'

/**
 * A young child's calendar is one screen (docs/plans/2026-12-22-family-redesign/calendar.md
 * → Children): what is on now, what is next, and tomorrow behind a button.
 * Large cards with the faces of who is involved, a sun or a moon for the part
 * of the day, and a press that reads the card aloud. Nothing is added here:
 * "Ask a grown-up" opens the family chat. The people who can see the day are
 * shown by their faces, and read aloud too.
 */
export const YoungDayPage = () => {
  const { t, i18n } = useTranslation('family-calendar')
  const { me, token } = useAuthSession()
  const openRoute = useOpenRoute()
  const family = useFamilyChats()
  const say = useReadAloud(i18n.language)
  const now = useKeepFresh()
  const todayKey = dayKey(now)
  const [showsTomorrow, setShowsTomorrow] = useState(false)
  const days = useMemo(() => { const today = dayOfKey(todayKey)!; return [today, addDays(today, 1)] }, [todayKey])
  const week = useTeamCalendarWeek(
    me?.context.teamId ?? null, days[0]!.toISOString(), addDays(days[0]!, 2).toISOString())
  const roster = useMemo(() => (week.data?.roster.length ? week.data.roster : week.data?.people ?? []), [week.data])
  const people = useMemo(() => familyPeopleOf(roster), [roster])
  const selfId = roster.find((person) => person.self)?.userId ?? me?.user.id ?? null
  const [today, tomorrow] = useMemo(() => layoutWeek(week.data, days).map((day) => dayFor(day, selfId)),
    [days, selfId, week.data])
  const time = useMemo(() => new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }), [i18n.language])
  const list = (names: readonly string[]) =>
    new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(names)

  const partWords = (date: Date): string => {
    switch (dayPartOf(date)) {
      case 'morning': return t('young.part.morning')
      case 'afternoon': return t('young.part.afternoon')
      case 'evening': return t('young.part.evening')
      case 'night': return t('young.part.night')
    }
  }
  const card = ({ entry, when }: YoungMoment, tomorrows: boolean) => {
    const busy = entry.kind === 'event' && entry.title === undefined
    const title = busy ? t('busy') : entry.title || t('untitled')
    const label = tomorrows ? null : when === 'now' ? t('young.now') : when === 'next' ? t('young.next') : null
    const words = entry.allDay ? t('allDay')
      : t('young.time', { part: partWords(entry.start), time: time.format(entry.start) })
    const part = entry.allDay ? 'morning' : dayPartOf(entry.start)
    const faces = entryFaces(entry, people)
    const others = faces.filter((person) => !person.self).map((person) => firstName(person.displayName))
    const company = faces.length === 0 ? t('young.withFamily') : others.length > 0 ? t('young.with', { names: list(others) }) : null
    const spoken = [label, title, words, entry.location, company].filter(Boolean).join('. ')
    const body = (
      <>
        <span aria-hidden="true" className="fcal-young-sky" data-part={part}>
          <Icon name={part === 'morning' || part === 'afternoon' ? 'sun' : 'moon'} size="lg" />
        </span>
        <span aria-hidden="true" className="fcal-young-text">
          {label ? <span className="fcal-young-label">{label}</span> : null}
          <span className="fcal-young-title">{title}</span>
          <span className="fcal-young-time">{words}</span>
          {entry.location ? <span className="fcal-young-where">{entry.location}</span> : null}
        </span>
        <span aria-hidden="true" className="fcal-young-faces">
          {faces.length === 0 ? <span className="fcal-entry-family">{t('entry.everyone')}</span>
            : faces.map((person) => <EntryFace key={person.userId} person={person} size={40} token={token} />)}
        </span>
      </>
    )
    return (
      <div key={entry.key} role="listitem">
        {say ? (
          <button aria-label={spoken} className="fcal-young-card" data-testid="fcal-young-card" data-when={when}
            onClick={() => say(spoken)} type="button">{body}</button>
        ) : <div aria-label={spoken} className="fcal-young-card" data-testid="fcal-young-card" data-when={when}>{body}</div>}
      </div>
    )
  }

  const moments = youngMoments(today?.entries ?? [], now)
  // An evening with the day behind it is not a day with nothing on.
  const hadSomething = (today?.entries ?? []).some((entry) => entry.kind !== 'item')
  const later: YoungMoment[] = (tomorrow?.entries ?? []).filter((entry) => entry.kind !== 'item')
    .map((entry) => ({ entry, when: entry.allDay ? 'allDay' : 'later' }))
  const others = roster.filter((person) => !person.self)
  const seen = others.length > 0 ? t('young.seenBy', { names: list(others.map((person) => firstName(person.displayName))) }) : null
  const chat = family.familyChat ? `/family/chat/${family.familyChat.channel.id}` : '/family/chat'

  return (
    <FamilyPage title={t('myDay')}>
      <QueryState
        errorLabel={t('weekError')}
        loadingLabel={t('weekLoading')}
        query={{ isError: week.isError && !week.data, isLoading: !week.data && !week.isError, refetch: week.refetch }}
      >
        {() => (
          <div className="fcal-young" data-testid="fcal-young">
            {moments.length === 0
              ? <FamilyEmptyState body={hadSomething ? t('young.allDone') : t('young.nothingToday')} helper="tick" />
              : <div className="fcal-young-list" role="list">{moments.map((moment) => card(moment, false))}</div>}
            <FamilyButton aria-expanded={showsTomorrow} className="fcal-young-tomorrow" data-testid="fcal-young-tomorrow"
              onClick={() => setShowsTomorrow((shown) => !shown)} tone="quiet">
              {t('tomorrow')}
              <Icon name={showsTomorrow ? 'chevronUp' : 'chevronDown'} />
            </FamilyButton>
            {showsTomorrow ? (
              later.length === 0 ? <p className="fcal-young-quiet">{t('young.nothingTomorrow')}</p>
                : <div className="fcal-young-list" role="list">{later.map((moment) => card(moment, true))}</div>
            ) : null}
            <FamilyButton className="fcal-young-ask" data-testid="fcal-young-ask" onClick={() => void openRoute(chat)}>
              {t('young.ask')}
            </FamilyButton>
            {seen ? (
              <button className="fcal-young-seen" data-testid="fcal-young-seen" disabled={!say}
                onClick={() => say?.(seen)} type="button">
                <span aria-hidden="true" className="fcal-young-seen-faces">
                  {others.map((person) => (
                    <UserAvatar displayName={person.displayName} key={person.userId} size={32} token={token}
                      userId={person.userId} />
                  ))}
                </span>
                <span>{seen}</span>
              </button>
            ) : null}
          </div>
        )}
      </QueryState>
    </FamilyPage>
  )
}
