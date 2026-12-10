import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  AddTaskDocumentLinkResultSchema, DocumentLinkedTicketsSchema, TaskLinkedDocumentSchema,
} from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from '../tasks/keys'
import { knowledgeKeys } from './keys'

export const useTaskDocumentLinks = (taskId: string) => {
  const client = useApiClient()
  return useQuery({ queryKey: taskKeys.documentLinks(taskId),
    queryFn: async () => z.array(TaskLinkedDocumentSchema).parse(
      await client.get(`/api/knowledge-base/tasks/${taskId}/links`)),
  })
}

/** The tickets that link a document, a page at a time. A ticket the reader cannot open never arrives. */
export const useDocumentLinkedTickets = (pageId: string) => {
  const client = useApiClient()
  const query = useInfiniteQuery({
    // Another document's tickets are not this document's links.
    placeholderData: undefined,
    queryKey: knowledgeKeys.linkedTickets(pageId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => DocumentLinkedTicketsSchema.parse(await client.get(
      `/api/knowledge-base/pages/${pageId}/tickets${pageParam ? `?after=${encodeURIComponent(pageParam)}` : ''}`)),
    getNextPageParam: (lastPage) => lastPage.next,
  })
  return { ...query, tickets: query.data?.pages.flatMap((page) => page.tickets) ?? [] }
}

// A link change is visible from both ends: the ticket's Documents and the document's tickets.
const useInvalidateLink = (taskId: string) => {
  const cache = useQueryClient()
  return (pageId: string) => {
    void cache.invalidateQueries({ queryKey: taskKeys.documentLinks(taskId) })
    void cache.invalidateQueries({ queryKey: knowledgeKeys.linkedTickets(pageId) })
  }
}

export const useAddTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const invalidate = useInvalidateLink(taskId)
  return useMutation({ mutationFn: async (pageId: string) => AddTaskDocumentLinkResultSchema.parse(
    await client.post(`/api/knowledge-base/tasks/${taskId}/links`, { pageId })),
  onSuccess: (_result, pageId) => invalidate(pageId),
  })
}

export const useRemoveTaskDocumentLink = (taskId: string) => {
  const client = useApiClient()
  const invalidate = useInvalidateLink(taskId)
  return useMutation({ mutationFn: (pageId: string) => client.delete(
    `/api/knowledge-base/tasks/${taskId}/links/${pageId}`),
  onSuccess: (_result, pageId) => invalidate(pageId),
  })
}
