import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  DEFAULT_CALENDAR_VISIBILITY,
  parseCalendarVisibility,
  type CalendarVisibility,
  type TeamCalendarWeek,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useAuthorizeCommsConnection } from '../connections/authorization'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { teamCalendarKeys } from './keys'
import { weekInOwnDays } from './own-days'
import { sameWeekRange } from './week-selection'

export const useTeamCalendarWeek = (
  teamId: string | null,
  from: string,
  to: string,
  people: readonly string[] | null = null,
  mode: 'current' | 'retainRoster' = 'current',
) => {
  const queryKey = teamCalendarKeys.week(teamId, from, to, people)
  return useApiQuery<TeamCalendarWeek>({
    enabled: Boolean(teamId),
    placeholderData: (previous, query) =>
      mode === 'retainRoster' && sameWeekRange(query?.queryKey, queryKey) ? previous : undefined,
    path: withQueryParams('/api/v1/comms/calendar/team-week', { from, people: people?.join(','), to }),
    queryKey,
    select: weekInOwnDays,
    staleTime: 30_000,
  })
}

export const useCalendarVisibility = () => {
  const settings = useScopedSettings('user', [CALENDAR_VISIBILITY_SETTING_KEY])
  const setting = settingFor(settings.data, CALENDAR_VISIBILITY_SETTING_KEY)
  const value: CalendarVisibility = setting
    ? parseCalendarVisibility(setting.value, setting.value !== null)
    : DEFAULT_CALENDAR_VISIBILITY
  return {
    chosen: Boolean(setting && setting.value !== null),
    isError: settings.isError,
    isLoading: settings.isLoading,
    value,
  }
}

export const useSetCalendarVisibility = () => {
  const write = useWriteScopedSetting()
  return useApiMutation<unknown, CalendarVisibility>({
    invalidate: [teamCalendarKeys.all],
    mutationFn: (_api, value) =>
      write.mutateAsync({ key: CALENDAR_VISIBILITY_SETTING_KEY, locked: false, scope: 'user', value }),
  })
}

export const useConnectCalendar = () => {
  const { authorize, isPending } = useAuthorizeCommsConnection()
  return {
    connect: (input: {
      provider: 'google' | 'microsoft'
      connectionId?: string
      allowChanges?: boolean
      returnTo?: string
    }) =>
      authorize({
        capabilities: input.allowChanges ? ['calendar.read', 'calendar.write'] : ['calendar.read'],
        provider: input.provider,
        ...(input.connectionId ? { connectionId: input.connectionId } : {}),
        ...(input.returnTo ? { returnTo: input.returnTo } : {}),
      }),
    isPending,
  }
}
