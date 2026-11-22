import { useQueryClient } from '@tanstack/react-query'
import type { NessieCalendarCreate, NessieCalendarEvent, NessieEventWrite } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { teamCalendarKeys } from './keys'

/**
 * Calendars kept in Nessie (`/api/calendars`, docs/standards/nessie-calendars.md):
 * create, rename and remove a calendar, and write the events on it. The
 * calendars and their events are read with the team's week, so every change
 * here reads the week again.
 */
export const useNessieCalendarActions = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const changed = () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) }
  return {
    createCalendar: useMutation({
      mutationFn: (input: NessieCalendarCreate) => apiClient.post<{ id: string }>('/api/calendars', input),
      onSuccess: changed,
    }),
    renameCalendar: useMutation({
      mutationFn: (input: { id: string; name: string }) =>
        apiClient.patch<{ id: string }>(`/api/calendars/${input.id}`, { name: input.name }),
      onSuccess: changed,
    }),
    removeCalendar: useMutation({
      mutationFn: (id: string) => apiClient.delete<{ id: string }>(`/api/calendars/${id}`),
      onSuccess: changed,
    }),
    /** Add an event to a calendar, or replace one that is there. */
    saveEvent: useMutation({
      mutationFn: (input: { calendarId: string; eventId?: string; event: NessieEventWrite }) => (input.eventId
        ? apiClient.put<NessieCalendarEvent>(`/api/calendars/events/${input.eventId}`, input.event)
        : apiClient.post<NessieCalendarEvent>(`/api/calendars/${input.calendarId}/events`, input.event)),
      onSuccess: changed,
    }),
    removeEvent: useMutation({
      mutationFn: (id: string) => apiClient.delete<{ id: string }>(`/api/calendars/events/${id}`),
      onSuccess: changed,
    }),
  }
}
