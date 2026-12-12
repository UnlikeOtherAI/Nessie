import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { TaskRecord } from '@nessie/schemas'

import { iterationKeys } from '../iterations/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from './keys'

/**
 * Epics in the admin (docs/standards/ticket-types-and-epics.md): an epic's
 * tickets and the ticket pickers all read the one human ticket search,
 * `GET /api/v1/tasks/search`, given filters — one entitled, disclosure-filtered
 * read, never a second visibility rule.
 */

/** How many of an epic's tickets one page shows before *Show more tickets*. */
export const EPIC_TICKETS_PAGE_SIZE = 25

/** Explicit search filters. Omitted board/type includes all entitled tickets in the selected team. */
export type TicketSearch = {
  boardId?: string
  isEpic?: boolean
  includeArchived?: boolean
  /** `none`: only tickets that are in no epic (*Add existing…*). */
  parentTaskId?: 'none'
}

const searchPath = (params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, value)
  return `/api/v1/tasks/search?${search.toString()}`
}

/** An epic's tickets, archived ones included, 25 at a time in the search's keyset order. */
export const useEpicTickets = (epicId: string | null | undefined) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    queryKey: taskKeys.epicTickets(epicId ?? undefined),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiClient.getPage<TaskRecord[]>(searchPath({
      parentTaskId: epicId ?? '',
      includeArchived: 'true',
      limit: String(EPIC_TICKETS_PAGE_SIZE),
      cursor: pageParam ?? undefined,
    })),
    getNextPageParam: (lastPage) => (lastPage.meta?.hasMore ? lastPage.meta.nextCursor ?? null : null),
    enabled: Boolean(epicId),
  })
  return { ...query, tickets: query.data?.pages.flatMap((page) => page.data) ?? [] }
}

/** Minimum typed characters the search takes as text; fewer lists by filter alone. */
const MIN_QUERY = 2

/**
 * Whether the search waits for typed text. The server lists by a board, epic or
 * parent filter alone; including archived tickets only widens a search.
 */
export const ticketSearchNeedsText = (search: TicketSearch, text: string): boolean =>
  text.trim().length < MIN_QUERY && !search.boardId && search.isEpic === undefined && !search.parentTaskId

/** The tickets a picker offers: the board's epics, or its tickets in no epic, with or without text. */
export const useTicketSearch = (search: TicketSearch | null, text: string, enabled: boolean) => {
  const apiClient = useApiClient()
  const query = text.trim().length >= MIN_QUERY ? text.trim() : undefined
  const path = search
    ? searchPath({
        boardId: search.boardId,
        includeArchived: search.includeArchived === undefined ? undefined : String(search.includeArchived),
        isEpic: search.isEpic === undefined ? undefined : String(search.isEpic),
        parentTaskId: search.parentTaskId,
        query,
        limit: String(EPIC_TICKETS_PAGE_SIZE),
      })
    : ''
  return useQuery<TaskRecord[]>({
    queryKey: taskKeys.ticketSearch(path),
    queryFn: () => apiClient.get<TaskRecord[]>(path),
    enabled: enabled && Boolean(search && !ticketSearchNeedsText(search, text)),
    // Typing narrows the same board's list: the last answer stays until the next arrives.
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
}

/**
 * Put a ticket in an epic, or take it out: the child is written at once
 * (`PATCH /api/v1/tasks/:id { parentTaskId }`), the way a comment is, and the
 * epic's own draft is untouched.
 */
export const useSetTicketEpic = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    /** `epicId`: the epic whose tickets changed — the one joined, or the one left. */
    mutationFn: (input: { taskId: string; parentTaskId: string | null; epicId: string }) =>
      apiClient.patch<TaskRecord>(`/api/v1/tasks/${input.taskId}`, { parentTaskId: input.parentTaskId }),
    onSuccess: (_task, input) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.presented(input.taskId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
      void queryClient.invalidateQueries({ queryKey: iterationKeys.all })
    },
    // The epic's progress is its own read, whichever way the write went.
    onSettled: (_task, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.presented(input.epicId) })
    },
  })
}
