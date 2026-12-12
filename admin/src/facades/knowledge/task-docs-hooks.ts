import { uploadFileWithProgress, type UploadProgress } from '../../lib/upload-xhr'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import type { KnowledgePageRecord } from './hooks'

export const useTaskPages = (taskId?: string) =>
  useApiQuery<KnowledgePageRecord[]>({
    enabled: Boolean(taskId),
    keepPrevious: true,
    path: `/api/knowledge-base/tasks/${taskId}/pages`,
    queryKey: taskKeys.documents(taskId),
  })

export const useCreateTaskPage = (taskId?: string) =>
  useApiMutation({
    invalidate: [taskKeys.documents(taskId)],
    mutationFn: (api, input: { title: string; body?: string; kind?: 'document' | 'spreadsheet' }) =>
      api.post<KnowledgePageRecord>(`/api/knowledge-base/tasks/${taskId}/pages`, input),
  })

type UploadVars = { file: File; onProgress?: (progress: UploadProgress) => void }

export const useUploadTaskFile = (taskId?: string) => {
  const { token } = useAuthSession()
  return useApiMutation({
    invalidate: [taskKeys.documents(taskId)],
    mutationFn: (_api, { file, onProgress }: UploadVars) =>
      uploadFileWithProgress<KnowledgePageRecord>(`/api/knowledge-base/tasks/${taskId}/files`, file, token, onProgress),
  })
}
