import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { AddTaskDocumentLinkResultSchema, TaskLinkedDocumentSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from '../tasks/keys'
import { relatedKeys } from '../related/keys'

export const useTaskDocumentLinks = (taskId: string) => {
  const client = useApiClient()
  return useQuery({ queryKey: taskKeys.documentLinks(taskId),
    queryFn: async () => z.array(TaskLinkedDocumentSchema).parse(
      await client.get(`/api/knowledge-base/tasks/${taskId}/links`)),
  })
}

// A link change is visible from both ends: the ticket's Documents and the document's tickets.
const useInvalidateLink = (taskId: string) => {
  const cache = useQueryClient()
  return () => {
    void cache.invalidateQueries({ queryKey: taskKeys.documentLinks(taskId) })
    void cache.invalidateQueries({ queryKey: relatedKeys.all })
  }
}

export const useAddTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const invalidate = useInvalidateLink(taskId)
  return useMutation({ mutationFn: async (pageId: string) => AddTaskDocumentLinkResultSchema.parse(
    await client.post(`/api/knowledge-base/tasks/${taskId}/links`, { pageId })),
  onSuccess: () => invalidate(),
  })
}

export const useRemoveTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const invalidate = useInvalidateLink(taskId)
  return useMutation({ mutationFn: (pageId: string) => client.delete(
    `/api/knowledge-base/tasks/${taskId}/links/${pageId}`),
  onSuccess: () => invalidate(),
  })
}
