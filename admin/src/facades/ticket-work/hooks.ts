import type { QueryClient } from '@tanstack/react-query'
import {
  TICKET_WORK_LIVE_STATUSES,
  type BoardTicketWorkRecord,
  type TaskTicketWorkRecord,
  type TicketWorkThreadGate,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { threadKeys } from '../threads/keys'

export type { BoardTicketWorkRecord, TaskTicketWorkRecord, TicketWorkThreadGate }

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

export const TICKET_WORK_LIVE_POLL_MS = 10_000
export const BOARD_TICKET_WORK_POLL_MS = 20_000
export const TICKET_WORK_AFTER_MOVE_MS = [3_000, 10_000] as const

export const followTicketWorkAfterMove = (queryClient: QueryClient, taskId: string): void => {
  for (const delay of TICKET_WORK_AFTER_MOVE_MS) {
    setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
      void queryClient.invalidateQueries({ queryKey: taskKeys.work(taskId) })
    }, delay)
  }
}

type Confirmation = { nonce: string; proof: string; expires: number }
type TicketStartReview = {
  confirmation: Confirmation
  preview: { agent: string; rule: string | null; title: string | null; purpose: string | null; detail: string | null
    evals: { id: string; title: string; description: string; links: { label: string; url: string }[] }[] }
}

export const useReviewTicketStart = (taskId: string) =>
  useApiMutation<TicketStartReview, string>({
    gcTime: 0,
    mutationFn: (api, triggerId) => api.post(`/api/v1/tasks/${taskId}/work/start/${triggerId}/confirmation`, {}),
  })

export const useStartTicketWork = (taskId: string) =>
  useApiMutation<unknown, { triggerId: string; confirmation: Confirmation }>({
    gcTime: 0,
    mutationFn: (api, { triggerId, confirmation }) =>
      api.post(`/api/v1/tasks/${taskId}/work/start/${triggerId}`, confirmation),
    onSuccess: (_data, _triggerId, { queryClient }) => followTicketWorkAfterMove(queryClient, taskId),
  })

export const useTaskTicketWork = (taskId?: string) =>
  useApiQuery<TaskTicketWorkRecord>({
    enabled: Boolean(taskId),
    path: `/api/v1/tasks/${taskId}/work`,
    queryKey: taskKeys.work(taskId),
    refetchInterval: (query) =>
      query.state.data?.records.some((record) => record.goalEnabled)
        ? false
        : query.state.data?.records.some((record) => LIVE.has(record.status))
          ? TICKET_WORK_LIVE_POLL_MS
          : false,
  })

export const useBoardTicketWork = (projectId?: string, boardId?: string) =>
  useApiQuery<BoardTicketWorkRecord>({
    enabled: Boolean(projectId && boardId),
    keepPrevious: true,
    path: `/api/v1/tasks/projects/${projectId}/boards/${boardId}/ticket-work`,
    queryKey: taskKeys.boardWork(projectId, boardId),
    refetchInterval: (query) =>
      (query.state.data?.cards ?? []).some((card) => LIVE.has(card.status)) ? BOARD_TICKET_WORK_POLL_MS : false,
  })

export const useTicketWorkThreadGate = (threadId: string | null | undefined, enabled: boolean, channelId?: string) =>
  useApiQuery<TicketWorkThreadGate | null>({
    enabled: enabled && Boolean(threadId),
    path: `/api/v1/tasks/threads/${encodeURIComponent(threadId ?? '')}/ticket-work`
      + (channelId ? '?channelId=' + encodeURIComponent(channelId) : ''),
    queryKey: threadKeys.ticketWorkInChannel(threadId ?? undefined, channelId),
  })

export const useCancelTicketWorkReminder = (taskId: string) =>
  useApiMutation<unknown, string>({
    waitForInvalidation: true,
    invalidateOnSettled: [taskKeys.work(taskId)],
    mutationFn: (apiClient, reminderId) => apiClient.delete(`/api/v1/tasks/${taskId}/work/reminders/${reminderId}`),
  })
