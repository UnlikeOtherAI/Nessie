import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { AddTaskDocumentLinkResultSchema, TaskLinkedDocumentSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from '../tasks/keys'

export const useTaskDocumentLinks = (taskId: string) => {
  const client = useApiClient()
  return useQuery({ queryKey: taskKeys.documentLinks(taskId),
    queryFn: async () => z.array(TaskLinkedDocumentSchema).parse(
      await client.get(`/api/knowledge-base/tasks/${taskId}/links`)),
  })
}

export const useAddTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (pageId: string) => AddTaskDocumentLinkResultSchema.parse(
    await client.post(`/api/knowledge-base/tasks/${taskId}/links`, { pageId })),
  onSuccess: () => { void cache.invalidateQueries({ queryKey: taskKeys.documentLinks(taskId) }) },
  })
}

export const useRemoveTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: (pageId: string) => client.delete(
    `/api/knowledge-base/tasks/${taskId}/links/${pageId}`),
  onSuccess: () => { void cache.invalidateQueries({ queryKey: taskKeys.documentLinks(taskId) }) },
  })
}
