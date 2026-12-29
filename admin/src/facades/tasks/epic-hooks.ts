import { useInfiniteQuery } from '@tanstack/react-query'
import { parseTicketReference, type TaskRecord, type TaskSearchRecord } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { iterationKeys } from '../iterations/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from './keys'

export const EPIC_TICKETS_PAGE_SIZE = 25

export type TicketSearch = {
  boardId?: string
  /** The board listed while nothing is typed; the typed search still covers the whole team. */
  restingBoardId?: string
  isEpic?: boolean
  includeArchived?: boolean
  includeColumn?: boolean
  parentTaskId?: 'none'
}

export const useEpicTickets = (epicId: string | null | undefined) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    queryKey: taskKeys.epicTickets(epicId ?? undefined),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<TaskRecord[]>(withQueryParams('/api/v1/tasks/search', {
        parentTaskId: epicId ?? '',
        includeArchived: 'true',
        limit: EPIC_TICKETS_PAGE_SIZE,
        cursor: pageParam ?? undefined,
      })),
    getNextPageParam: (lastPage) => (lastPage.meta?.hasMore ? lastPage.meta.nextCursor ?? null : null),
    enabled: Boolean(epicId),
  })
  return { ...query, tickets: query.data?.pages.flatMap((page) => page.data) ?? [] }
}

const MIN_QUERY = 2

/** What the search is asked: words of two characters or more, or a ticket's number, a single digit included. */
export const ticketSearchText = (text: string): string | undefined => {
  const typed = text.trim()
  if (typed.length >= MIN_QUERY) return typed
  return parseTicketReference(typed) ? `#${typed}` : undefined
}

export const ticketSearchNeedsText = (search: TicketSearch, text: string): boolean =>
  ticketSearchText(text) === undefined && (Boolean(text.trim()) || (
    !search.boardId && !search.restingBoardId && search.isEpic === undefined && !search.parentTaskId
  ))

export const useTicketSearch = (search: TicketSearch | null, text: string, enabled: boolean) => {
  const query = ticketSearchText(text)
  const path = search
    ? withQueryParams('/api/v1/tasks/search', {
        boardId: search.boardId ?? (query ? undefined : search.restingBoardId),
        includeArchived: search.includeArchived === undefined ? undefined : String(search.includeArchived),
        includeColumn: search.includeColumn ? 'true' : undefined,
        isEpic: search.isEpic === undefined ? undefined : String(search.isEpic),
        parentTaskId: search.parentTaskId,
        query,
        limit: EPIC_TICKETS_PAGE_SIZE,
      })
    : ''
  return useApiQuery<TaskSearchRecord[]>({
    enabled: enabled && Boolean(search && !ticketSearchNeedsText(search, text)),
    path,
    queryKey: taskKeys.ticketSearch(path),
    staleTime: 15_000,
  })
}

export const useSetTicketEpic = () =>
  useApiMutation({
    mutationFn: (api, input: { taskId: string; parentTaskId: string | null; epicId: string }) =>
      api.patch<TaskRecord>(`/api/v1/tasks/${input.taskId}`, { parentTaskId: input.parentTaskId }),
    invalidate: (_task, input) => [taskKeys.presented(input.taskId), taskKeys.all, iterationKeys.all],
    onSettled: (_task, _error, input, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.presented(input.epicId) })
    },
  })
