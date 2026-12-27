import { useInfiniteQuery } from '@tanstack/react-query'
import type {
  CalendarBookable, CalendarBookablePatch, CalendarBookableWrite, CalendarCopy, CalendarCrew, CalendarCrewPatch,
  CalendarCrewWrite, CalendarLinked, CalendarLinkedQuery, CalendarPlace, CalendarPlacePatch, CalendarPlaceWrite,
  CalendarPublish, CalendarPublished, CalendarSchedule, NessieCalendarEvent, NessieCalendarPlanners,
  NessieEventAnswerWrite, NessieEventDetail,
  NessieEventPatch, NessieEventProgressWrite, NessieEventScope, NessieEventWrite,
} from '@nessie/schemas'

import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { TaskRecord } from '../tasks/hooks'
import { taskKeys } from '../tasks/keys'
import { teamCalendarKeys } from './keys'
import { detailInOwnDays, linkedInOwnDays, scheduleInOwnDays } from './own-days'

/**
 * Planning on the calendars kept in Nessie (docs/standards/nessie-calendars.md):
 * the shifts of a range with everything a plan is made of, one event whole,
 * and each change to them. Every change reads all the calendar's answers
 * again, because one shift is on the board, on people's own days, on its
 * project and on its page.
 */

const EVENTS = '/api/v1/comms/calendars/events'
const changed = [teamCalendarKeys.all] as const

export const useCalendarSchedule = (teamId: string | null, from: string, to: string, {
  enabled = true, keepPrevious = false,
}: { enabled?: boolean; keepPrevious?: boolean } = {}) =>
  useApiQuery<CalendarSchedule>({
    enabled: enabled && Boolean(teamId),
    // Shifts can publish every draft in the returned range. Never offer the old range under new dates.
    keepPrevious,
    path: withQueryParams('/api/v1/comms/calendar/schedule', { from, to }),
    queryKey: teamCalendarKeys.schedule(teamId, from, to),
    select: scheduleInOwnDays,
    staleTime: 30_000,
  })

/**
 * What a team plans with, whatever day is on screen: its crews, places and
 * vehicles, its calendars, and whether the reader plans its shifts.
 */
export const usePlanningSetup = (teamId: string | null, enabled = true) => {
  const from = new Date()
  from.setHours(0, 0, 0, 0)
  const to = new Date(from)
  to.setDate(to.getDate() + 1)
  return useCalendarSchedule(teamId, from.toISOString(), to.toISOString(), { enabled })
}

export const useCalendarEvent = (teamId: string | null, eventId: string) =>
  useApiQuery<NessieEventDetail>({
    enabled: Boolean(teamId && eventId),
    path: `${EVENTS}/${encodeURIComponent(eventId)}`,
    queryKey: teamCalendarKeys.event(teamId, eventId),
    select: detailInOwnDays,
    staleTime: 15_000,
  })

/** The one thing whose planned events are asked for, and which way in time. */
export type LinkedThing = Pick<CalendarLinkedQuery,
  'project' | 'task' | 'place' | 'crew' | 'bookable' | 'person' | 'record'> & { when?: CalendarLinkedQuery['when'] }

export const useLinkedEvents = (teamId: string | null, thing: LinkedThing | null) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    enabled: Boolean(teamId && thing),
    queryKey: teamCalendarKeys.linked(teamId, thing ?? {}),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => linkedInOwnDays(await apiClient.get<CalendarLinked>(
      withQueryParams('/api/v1/comms/calendar/linked', { ...thing, cursor: pageParam ?? undefined }))),
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  })
  return {
    ...query,
    events: query.data?.pages.flatMap((page) => page.events) ?? [],
    people: query.data?.pages.flatMap((page) => page.people) ?? [],
  }
}

/** The reader's own open tickets, for planning time for them. */
export const useOwnOpenTickets = (enabled = true) =>
  useApiQuery<TaskRecord[], TaskRecord[]>({
    enabled,
    path: withQueryParams('/api/v1/tasks', { assignee: 'me' }),
    queryKey: taskKeys.mine,
    select: openTickets,
    staleTime: 60_000,
  })
const CLOSED: ReadonlySet<TaskRecord['status']> = new Set(['done', 'failed', 'cancelled'])
const openTickets = (tasks: TaskRecord[]): TaskRecord[] =>
  tasks.filter((task) => !task.archivedAt && !CLOSED.has(task.status))

/** The calendar a new event goes on: one by id, or one of the two made with their first event. */
export type EventCalendar = string | 'schedule' | 'mine'

export const useCreateCalendarEvent = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: { calendarId: EventCalendar; event: NessieEventWriteInput }) =>
      api.post<NessieCalendarEvent>(`/api/v1/comms/calendars/${input.calendarId}/events`, input.event),
  })
/** An event as it is sent: what has a default may be left out. */
export type NessieEventWriteInput = Pick<NessieEventWrite, 'title' | 'start' | 'end'>
  & Partial<Omit<NessieEventWrite, 'title' | 'start' | 'end'>>

export const useChangeCalendarEvent = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: { eventId: string; patch: Partial<NessieEventPatch> }) =>
      api.patch<NessieCalendarEvent>(`${EVENTS}/${input.eventId}`, input.patch),
  })

export const useRemoveCalendarEvent = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: { eventId: string; scope: NessieEventScope }) =>
      api.delete<{ id: string }>(withQueryParams(`${EVENTS}/${input.eventId}`, { scope: input.scope })),
  })

/** What a person does with something they are named on: answer it, start and finish it, or take an open place. */
export const useAnswerCalendarEvent = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: { eventId: string } & ({ answer: NessieEventAnswerWrite }
      | { progress: NessieEventProgressWrite['progress'] } | { take: true })) =>
      'answer' in input ? api.post<unknown>(`${EVENTS}/${input.eventId}/answer`, input.answer)
        : 'take' in input ? api.post<unknown>(`${EVENTS}/${input.eventId}/take`, {})
          : api.post<unknown>(`${EVENTS}/${input.eventId}/progress`, { progress: input.progress }),
  })

export const usePublishSchedule = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: CalendarPublish) =>
      api.post<CalendarPublished>('/api/v1/comms/calendar/schedule/publish', input),
  })

export const useCopySchedule = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: CalendarCopy) =>
      api.post<{ copied: number }>('/api/v1/comms/calendar/schedule/copy', input),
  })

/** Who may change one of the team's calendars: everybody in the team, or the people named. */
export const useSetPlanners = () =>
  useApiMutation({
    invalidate: changed,
    mutationFn: (api, input: { calendarId: string; planners: NessieCalendarPlanners }) =>
      api.patch<{ id: string }>(`/api/v1/comms/calendars/${input.calendarId}`, { planners: input.planners }),
  })

/** Crews, places, and vehicles, rooms and equipment: read with the schedule, each written the same way. */
type ResourceKinds = {
  crews: { row: CalendarCrew; write: Partial<CalendarCrewWrite> & { name: string }; patch: CalendarCrewPatch }
  places: { row: CalendarPlace; write: Partial<CalendarPlaceWrite> & { name: string }; patch: CalendarPlacePatch }
  bookables: {
    row: CalendarBookable
    write: Partial<CalendarBookableWrite> & Pick<CalendarBookableWrite, 'name' | 'kind'>
    patch: CalendarBookablePatch
  }
}
export type CalendarResourceKind = keyof ResourceKinds

export const useCalendarResource = <K extends CalendarResourceKind>(kind: K) => {
  const path = `/api/v1/comms/calendar/${kind}`
  return {
    create: useApiMutation({
      invalidate: changed,
      mutationFn: (api, input: ResourceKinds[K]['write']) => api.post<ResourceKinds[K]['row']>(path, input),
    }),
    change: useApiMutation({
      invalidate: changed,
      mutationFn: (api, input: { id: string; patch: ResourceKinds[K]['patch'] }) =>
        api.patch<ResourceKinds[K]['row']>(`${path}/${input.id}`, input.patch),
    }),
    remove: useApiMutation({
      invalidate: changed,
      mutationFn: (api, id: string) => api.delete<{ id: string }>(`${path}/${id}`),
    }),
  }
}
