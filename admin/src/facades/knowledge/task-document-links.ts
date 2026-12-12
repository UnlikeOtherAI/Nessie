import { z } from 'zod'
import { AddTaskDocumentLinkResultSchema, TaskLinkedDocumentSchema } from '@nessie/schemas'
import { relatedKeys } from '../related/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'

export const useTaskDocumentLinks = (taskId: string) =>
  useApiQuery({
    queryFn: async (api) => z.array(TaskLinkedDocumentSchema).parse(
      await api.get(`/api/knowledge-base/tasks/${taskId}/links`),
    ),
    queryKey: taskKeys.documentLinks(taskId),
  })

const linkInvalidation = (taskId: string) => [taskKeys.documentLinks(taskId), relatedKeys.all] as const

export const useAddTaskDocumentLink = (taskId: string) =>
  useApiMutation({
    invalidate: linkInvalidation(taskId),
    mutationFn: async (api, pageId: string) =>
      AddTaskDocumentLinkResultSchema.parse(await api.post(`/api/knowledge-base/tasks/${taskId}/links`, { pageId })),
  })

export const useRemoveTaskDocumentLink = (taskId: string) =>
  useApiMutation({
    invalidate: linkInvalidation(taskId),
    mutationFn: (api, pageId: string) => api.delete(`/api/knowledge-base/tasks/${taskId}/links/${pageId}`),
  })
