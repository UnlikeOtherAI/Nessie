import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { NessieCalendarCreate, NessieCalendarEvent, NessieCalendarList, NessieEventWrite } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { teamCalendarKeys } from './keys'

/**
 * Calendars kept in Nessie (`/api/v1/comms/calendars`, docs/standards/nessie-calendars.md):
 * create, rename and remove a calendar, and write the events on it. The
 * calendars and their events are read with the team's week, so every change
 * here reads the week again.
 */
/**
 * The reader's Calendars list (`GET /api/v1/comms/calendars`): their own provider
 * accounts in the selected team and the calendars kept in Nessie they may
 * read. The menu's Calendars section lists it; it is read again whenever a
 * calendar is created, renamed or removed.
 */
export const useCalendarDirectory = (teamId: string | null) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: Boolean(teamId),
    queryKey: teamCalendarKeys.directory(teamId),
    queryFn: () => apiClient.get<NessieCalendarList>('/api/v1/comms/calendars'),
    staleTime: 60_000,
  })
}

export const useNessieCalendarActions = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const changed = () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) }
  return {
    createCalendar: useMutation({
      mutationFn: (input: NessieCalendarCreate) => apiClient.post<{ id: string }>('/api/v1/comms/calendars', input),
      onSuccess: changed,
    }),
    renameCalendar: useMutation({
      mutationFn: (input: { id: string; name: string }) =>
        apiClient.patch<{ id: string }>(`/api/v1/comms/calendars/${input.id}`, { name: input.name }),
      onSuccess: changed,
    }),
    removeCalendar: useMutation({
      mutationFn: (id: string) => apiClient.delete<{ id: string }>(`/api/v1/comms/calendars/${id}`),
      onSuccess: changed,
    }),
    /** Add an event to a calendar, or replace one that is there. */
    saveEvent: useMutation({
      mutationFn: (input: { calendarId: string; eventId?: string; event: NessieEventWrite }) => (input.eventId
        ? apiClient.put<NessieCalendarEvent>(`/api/v1/comms/calendars/events/${input.eventId}`, input.event)
        : apiClient.post<NessieCalendarEvent>(`/api/v1/comms/calendars/${input.calendarId}/events`, input.event)),
      onSuccess: changed,
    }),
    removeEvent: useMutation({
      mutationFn: (id: string) => apiClient.delete<{ id: string }>(`/api/v1/comms/calendars/events/${id}`),
      onSuccess: changed,
    }),
  }
}
