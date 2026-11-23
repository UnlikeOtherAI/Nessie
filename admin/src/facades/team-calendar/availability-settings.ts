import { useQueryClient } from '@tanstack/react-query'
import {
  parseTimeOff,
  parseWorkingHours,
  TIME_OFF_SETTING_KEY,
  WORKING_HOURS_SETTING_KEY,
  type TimeOffEntry,
  type WorkingHours,
} from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { teamCalendarKeys } from './keys'

const KEYS = [WORKING_HOURS_SETTING_KEY, TIME_OFF_SETTING_KEY] as const

/**
 * The signed-in person's own working hours and time off: personal-only
 * settings read at their own level (docs/standards/team-calendar.md →
 * "Working hours and time off"). `hours` is null while the person has set
 * none; `hasHours` tells that apart from a read still in flight.
 */
export const useOwnAvailability = () => {
  const settings = useScopedSettings('user', KEYS)
  const hoursSetting = settingFor(settings.data, WORKING_HOURS_SETTING_KEY)
  return {
    isLoaded: settings.isSuccess,
    isError: settings.isError,
    hours: parseWorkingHours(hoursSetting?.value),
    /** A row exists, even one that no longer parses: the person has been here before. */
    hasHours: hoursSetting?.value !== null && hoursSetting?.value !== undefined,
    timeOff: parseTimeOff(settingFor(settings.data, TIME_OFF_SETTING_KEY)?.value),
  }
}

/** Save the person's working hours. The team's week draws them, so it is read again. */
export const useSetWorkingHours = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (hours: WorkingHours) => write.mutateAsync({
      key: WORKING_HOURS_SETTING_KEY, scope: 'user', value: hours, locked: false,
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
