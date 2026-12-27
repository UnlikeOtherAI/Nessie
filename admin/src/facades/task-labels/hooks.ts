import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  LABEL_PALETTE,
  TaskLabelRecordSchema,
  type CreateTaskLabelBody,
  type LabelColor,
  type TaskLabelRecord,
  type UpdateTaskLabelBody,
} from '@nessie/schemas'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation } from '../shared/api-hooks'

export type { TaskLabelRecord }

type LabelListResponse = { labels: TaskLabelRecord[] }

export const nextLabelColor = (existingCount: number): LabelColor => {
  const size = LABEL_PALETTE.length
  const index = ((Math.trunc(existingCount) % size) + size) % size
  return LABEL_PALETTE[index] ?? LABEL_PALETTE[0]
}

export const takenLabelFromError = (error: unknown): TaskLabelRecord | null => {
  if (!(error instanceof ApiClientError) || error.code !== 'LABEL_NAME_TAKEN') return null
  const details = error.details as { label?: unknown } | null | undefined
  for (const candidate of [details?.label, details]) {
    const parsed = TaskLabelRecordSchema.safeParse(candidate)
    if (parsed.success) return parsed.data
  }
  return null
}

export const useProjectLabels = (projectId?: string) => {
  const apiClient = useApiClient()
  return useQuery<LabelListResponse, Error, TaskLabelRecord[]>({
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get<LabelListResponse>(`/api/v1/tasks/projects/${projectId}/labels`),
    queryKey: projectKeys.labels(projectId ?? ''),
    select: (data) => data.labels,
  })
}

const boardLabelsPath = (projectId: string, boardId: string) =>
  `/api/v1/tasks/projects/${projectId}/boards/${boardId}/labels`

export const useBoardLabels = (projectId?: string, boardId?: string | null, options: { enabled?: boolean } = {}) => {
  const apiClient = useApiClient()
  return useQuery<LabelListResponse, Error, TaskLabelRecord[]>({
    enabled: Boolean(projectId && boardId) && (options.enabled ?? true),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === boardId ? previous : undefined,
    queryFn: () => apiClient.get<LabelListResponse>(boardLabelsPath(projectId ?? '', boardId ?? '')),
    queryKey: projectKeys.boardLabels(projectId ?? '', boardId ?? ''),
    select: (data) => data.labels,
  })
}

export type CreateBoardLabelInput = CreateTaskLabelBody & { adoptExisting?: boolean }

export const useCreateBoardLabel = (projectId: string, boardId: string) =>
  useApiMutation<TaskLabelRecord, CreateBoardLabelInput>({
    invalidate: created => [projectKeys.labels(created.projectId), taskKeys.all],
    onSuccess: (created, _variables, { queryClient }) => {
      // The destination picker can move on before this board's response arrives.
      queryClient.setQueryData<LabelListResponse>(
        projectKeys.boardLabels(created.projectId, created.boardId),
        (current) => {
          if (!current) return { labels: [created] }
          if (current.labels.some((label) => label.id === created.id)) return current
          return { labels: [...current.labels, created] }
        },
      )
    },
    mutationFn: async (api, { adoptExisting, ...body }) => {
      try {
        return await api.post<TaskLabelRecord>(boardLabelsPath(projectId, boardId), body)
      } catch (error) {
        const existing = adoptExisting ? takenLabelFromError(error) : null
        if (existing) return existing
        throw error
      }
    },
  })

export const useUpdateBoardLabel = (projectId: string, boardId: string) =>
  useApiMutation<TaskLabelRecord, UpdateTaskLabelBody & { id: string }>({
    invalidate: [projectKeys.labels(projectId), taskKeys.all],
    mutationFn: (api, { id, ...body }) => api.patch(`${boardLabelsPath(projectId, boardId)}/${id}`, body),
  })

export const useDeleteBoardLabel = (projectId: string, boardId: string) =>
  useApiMutation<null, string>({
    invalidate: [projectKeys.labels(projectId), taskKeys.all],
    mutationFn: (api, labelId) => api.delete<null>(`${boardLabelsPath(projectId, boardId)}/${labelId}`),
  })
