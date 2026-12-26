import type { NessieCalendarEvent } from '@nessie/schemas'
import { Check, Play, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'

export type Teammate = { userId: string; displayName: string | null; self?: boolean }

type Standing = 'accepted' | 'declined' | 'started' | 'finished'
/** Where a named person stands with a shift, the furthest thing first. */
export const standingOf = (event: Pick<NessieCalendarEvent, 'answers'>, userId: string): Standing | null => {
  const answer = event.answers?.find((candidate) => candidate.userId === userId)
  return !answer ? null : answer.finishedAt ? 'finished' : answer.startedAt ? 'started' : answer.answer
}
const STANDING_ICON = { accepted: Check, finished: Check, started: Play, declined: X } as const

export const StandingMark = ({ standing }: { standing: Standing | null }) => {
  const { t } = useTranslation('calendarPlan')
  if (!standing) return null
  const Icon = STANDING_ICON[standing]
  return (
    <span className="cal-standing" data-standing={standing} title={t(`standing.${standing}`)}>
      <Icon aria-hidden="true" size={9} strokeWidth={3} /><span className="cal-sr">{t(`standing.${standing}`)}</span>
    </span>
  )
}

/** The people an event names, as faces with what each answered. `leave` is whoever's row it is already on. */
export const PeopleFaces = ({ event, people, nameOf, leave, limit = 4 }: {
  event: Pick<NessieCalendarEvent, 'attendees' | 'everyone' | 'answers'>
  people: readonly Teammate[]
  nameOf: (person: Teammate | undefined) => string
  leave?: string | undefined
  limit?: number
}) => {
  const { t } = useTranslation('calendarPlan')
  const { token } = useAuthSession()
  if (event.everyone) return <span className="cal-everyone">{t('everyone')}</span>
  const named = event.attendees.filter((userId) => userId !== leave)
  if (named.length === 0) return null
  return (
    <span className="cal-faces">
      {named.slice(0, limit).map((userId) => {
        const person = people.find((candidate) => candidate.userId === userId)
        return (
          <span className="cal-face" key={userId} title={nameOf(person)}>
            <UserAvatar displayName={person?.displayName ?? null} size={20} token={token} userId={userId} />
            <StandingMark standing={standingOf(event, userId)} />
            <span className="cal-sr">{nameOf(person)}</span>
          </span>
        )
      })}
      {named.length > limit ? <span className="cal-faces-more">+{named.length - limit}</span> : null}
    </span>
  )
}
