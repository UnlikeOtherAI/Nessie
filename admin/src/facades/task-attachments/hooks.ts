import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AttachmentRecordSchema,
  MESSAGE_UPLOAD_MAX_BYTES,
  type RemoveTaskAttachmentBody,
  type TaskAttachmentList,
  type TaskAttachmentRecord,
} from '@nessie/schemas'
import {
  formatBytes,
  startFileUpload,
  type UploadProgress,
  type UploadStart,
} from '../../lib/upload-xhr'
import type { AttachmentRecord } from '../../lib/uploads'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'

export type { TaskAttachmentList, TaskAttachmentRecord }

export const TASK_UPLOAD_MAX_BYTES = MESSAGE_UPLOAD_MAX_BYTES

export const useTaskAttachments = (taskId?: string) =>
  useApiQuery<TaskAttachmentList, TaskAttachmentRecord[]>({
    enabled: Boolean(taskId),
    path: `/api/v1/tasks/${taskId}/attachments`,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === taskId ? previous : undefined,
    queryKey: taskKeys.attachments(taskId),
    select: (data) => data.attachments,
  })

export const useLinkTaskAttachments = (taskId: string) =>
  useApiMutation<TaskAttachmentList, string[]>({
    invalidate: [taskKeys.all],
    mutationFn: (apiClient, attachmentIds) =>
      apiClient.post<TaskAttachmentList>(`/api/v1/tasks/${taskId}/attachments`, { attachmentIds }),
  })

export type RemoveTaskAttachmentInput = { attachmentId: string; reason?: string }

export const useRemoveTaskAttachment = (taskId: string) =>
  useApiMutation<TaskAttachmentRecord, RemoveTaskAttachmentInput>({
    invalidateOnSettled: [taskKeys.all],
    mutationFn: (apiClient, { attachmentId, reason }) => {
      const trimmed = reason?.trim()
      const body: RemoveTaskAttachmentBody | undefined = trimmed ? { reason: trimmed } : undefined
      return apiClient.delete<TaskAttachmentRecord>(`/api/v1/tasks/${taskId}/attachments/${attachmentId}`, body)
    },
  })

export class TaskUploadTooLargeError extends Error {
  constructor(readonly filename: string) {
    super(`${filename} is larger than ${formatBytes(TASK_UPLOAD_MAX_BYTES)}`)
    this.name = 'TaskUploadTooLargeError'
  }
}

export type TaskUploadOptions = {
  onProgress?: (progress: UploadProgress) => void
  taskId?: string
}

export const useStartTaskUpload = () => {
  const { token } = useAuthSession()
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useCallback(
    (file: File, options: TaskUploadOptions = {}): UploadStart<AttachmentRecord> => {
      if (file.size > TASK_UPLOAD_MAX_BYTES) {
        const result = Promise.reject(new TaskUploadTooLargeError(file.name))
        result.catch(() => undefined)
        return { abort: () => undefined, result, xhr: new XMLHttpRequest() }
      }
      const started = startFileUpload<AttachmentRecord>({
        file,
        onProgress: options.onProgress,
        path: '/api/v1/knowledge/uploads',
        schema: AttachmentRecordSchema,
        token,
      })
      const taskId = options.taskId
      if (!taskId) return started
      return {
        ...started,
        result: started.result.then(async (attachment) => {
          await apiClient.post<TaskAttachmentList>(`/api/v1/tasks/${taskId}/attachments`, {
            attachmentIds: [attachment.id],
          })
          void queryClient.invalidateQueries({ queryKey: taskKeys.all })
          return attachment
        }),
      }
    },
    [apiClient, queryClient, token],
  )
}

export const useTaskImageUpload = (taskId?: string) => {
  const start = useStartTaskUpload()
  return useCallback(
    async (file: File, onProgress?: (progress: UploadProgress) => void): Promise<{ id: string }> => {
      const attachment = await start(file, { onProgress, taskId }).result
      return { id: attachment.id }
    },
    [start, taskId],
  )
}
