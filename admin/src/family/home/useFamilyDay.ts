import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { addDays, startOfDay, startOfWeek } from '../../components/features/team-calendar/days'
import { useTeamCalendarWeek } from '../../facades/team-calendar/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { familyPeopleOf, layoutWeek } from '../calendar/week'

/**
 * Today and tomorrow, from the week the family shares: the Calendar's own
 * read (`useTeamCalendarWeek`, the same week it opens on, so it paints at
 * once). Home's Today lists them and its first rows say what clashes.
 */
export const useFamilyDay = (now: Date) => {
  const { i18n } = useTranslation()
  const { me } = useAuthSession()
  const today = startOfDay(now)
  const tomorrow = addDays(today, 1)
  // Sunday's tomorrow is next week's Monday: read through it.
  const week = useTeamCalendarWeek(me?.context.teamId ?? null,
    startOfWeek(now).toISOString(), addDays(startOfWeek(tomorrow), 7).toISOString())
  const people = useMemo(() => familyPeopleOf(week.data?.roster.length ? week.data.roster : week.data?.people ?? []),
    [week.data])
  const time = useMemo(() => new Intl.DateTimeFormat(i18n.language, { hour: '2-digit', minute: '2-digit' }),
    [i18n.language])
  const [todays, tomorrows] = layoutWeek(week.data, [today, tomorrow])
  return {
    people,
    self: week.data?.people.find((person) => person.self),
    time,
    today: todays!,
    tomorrow: tomorrows!,
    week,
  }
}
