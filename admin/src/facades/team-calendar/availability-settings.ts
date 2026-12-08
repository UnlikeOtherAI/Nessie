import { useQueryClient } from '@tanstack/react-query'
import {
  parseTimeOff,
  parseWorkingWeek,
  TIME_OFF_SETTING_KEY,
  WORKING_HOURS_SETTING_KEY,
  workingHoursIn,
  type TimeOffEntry,
  type WorkingHours,
  type WorkingWeek,
} from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { useTimeZone } from '../person-settings/time-zone'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { teamCalendarKeys } from './keys'

const KEYS = [WORKING_HOURS_SETTING_KEY, TIME_OFF_SETTING_KEY] as const

/**
 * The signed-in person's own working hours and time off: personal-only
 * settings read at their own level (docs/standards/team-calendar.md →
 * "Working hours and time off"). `week` is null while the person has set
 * none; `hasHours` tells that apart from a read still in flight. The hours
 * are in the person's own time zone (`useTimeZone`).
 */
export const useOwnAvailability = () => {
  const settings = useScopedSettings('user', KEYS)
  const zone = useTimeZone()
  const hoursSetting = settingFor(settings.data, WORKING_HOURS_SETTING_KEY)
  const week = parseWorkingWeek(hoursSetting?.value)
  const hours: WorkingHours | null = week && zone.isLoaded ? workingHoursIn(week, zone) : null
  return {
    isLoaded: settings.isSuccess && zone.isLoaded,
    isError: settings.isError || zone.isError,
    /** The week as stored. */
    week,
    /** The week in the zone it is in (`workingHoursIn`), as the team's week draws it. */
    hours,
    /** A row exists, even one that no longer parses: the person has been here before. */
    hasHours: hoursSetting?.value !== null && hoursSetting?.value !== undefined,
    timeOff: parseTimeOff(settingFor(settings.data, TIME_OFF_SETTING_KEY)?.value),
  }
}

/**
 * Save the person's working week, with the zone the hours are in beside it so
 * a reader from before `clock.timeZone` still parses the row. The team's week
 * draws it, so it is read again.
 */
export const useSetWorkingHours = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (week: WorkingWeek) => write.mutateAsync({
      key: WORKING_HOURS_SETTING_KEY, scope: 'user', value: week, locked: false,
    }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
  })
}

/** Save the person's whole list of time off; an empty list clears the row. */
export const useSetTimeOff = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (entries: readonly TimeOffEntry[]) => write.mutateAsync({
      key: TIME_OFF_SETTING_KEY, scope: 'user', value: entries.length > 0 ? { entries } : null, locked: false,
    }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
  })
}
