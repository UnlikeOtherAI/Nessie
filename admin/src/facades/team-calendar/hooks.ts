import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  DEFAULT_CALENDAR_VISIBILITY,
  parseCalendarVisibility,
  type CalendarVisibility,
  type TeamCalendarWeek,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useAuthorizeCommsConnection } from '../connections/authorization'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { teamCalendarKeys } from './keys'

/**
 * The selected team's week (`GET /api/v1/comms/calendar/team-week`): each member's
 * calendar as far as they show it, and the dated tickets the reader can see.
 * Read fresh for every range and never kept beyond the query cache, so a
 * teammate's changed choice shows on the next read. `people` narrows the read
 * to those people's calendars; the answer's roster still names everybody.
 */
export const useTeamCalendarWeek = (
  teamId: string | null, from: string, to: string, people: readonly string[] | null = null,
) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: Boolean(teamId),
    placeholderData: keepPreviousData,
    queryKey: teamCalendarKeys.week(teamId, from, to, people),
    queryFn: () => apiClient.get<TeamCalendarWeek>(
      `/api/v1/comms/calendar/team-week?${new URLSearchParams({ from, to, ...(people ? { people: people.join(',') } : {}) }).toString()}`),
    // Someone else's choice can change at any time; a stale week would show it late.
    staleTime: 30_000,
  })
}

/** The signed-in person's own choice of what their team sees of their calendar. */
export const useCalendarVisibility = () => {
  const settings = useScopedSettings('user', [CALENDAR_VISIBILITY_SETTING_KEY])
  const setting = settingFor(settings.data, CALENDAR_VISIBILITY_SETTING_KEY)
  const value: CalendarVisibility = setting
    ? parseCalendarVisibility(setting.value, setting.value !== null)
    : DEFAULT_CALENDAR_VISIBILITY
  // Whether the person has pressed a choice, rather than reading the default.
  const chosen = Boolean(setting && setting.value !== null)
  return { isLoading: settings.isLoading, isError: settings.isError, value, chosen }
}

export const useSetCalendarVisibility = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (value: CalendarVisibility) => write.mutateAsync({
      key: CALENDAR_VISIBILITY_SETTING_KEY, scope: 'user', value, locked: false,
    }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
  })
}

/**
 * Connect a calendar, or allow the calendar on an account already connected
 * (a Microsoft account connected for mail): the one consent flow, asking only
 * for the calendar capability, widening `connectionId` when there is one.
 */
export const useConnectCalendar = () => {
  const { authorize, isPending } = useAuthorizeCommsConnection()
  return {
    connect: (input: {
      provider: 'google' | 'microsoft'
      connectionId?: string
      allowChanges?: boolean
      returnTo?: string
    }) => authorize({
      provider: input.provider,
      capabilities: input.allowChanges ? ['calendar.read', 'calendar.write'] : ['calendar.read'],
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      ...(input.returnTo ? { returnTo: input.returnTo } : {}),
    }),
    isPending,
  }
}
