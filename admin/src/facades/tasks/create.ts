import { ApiClientError, AuthSessionApiError } from '@nessie/client-core'
import { TaskRecordSchema, type TaskPriority, type TaskRecord } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

export type CreateTaskInput = {
  title: string
  purpose?: string
  detail?: string
  projectId?: string
  boardId?: string
  iterationId?: string
  storyPoints?: number
  priority?: TaskPriority
  dueDate?: string | null
  assigneeUserId?: string
  assigneeAgentId?: string
  labelIds?: string[]
  typeId?: string
  parentTaskId?: string
  attachmentIds?: string[]
}

/** A dropped reply can follow a committed write. Never discard the draft without a ticket id. */
export const createTask = async (api: ApiClient, input: CreateTaskInput): Promise<TaskRecord> => {
  const ticket = await api.post<TaskRecord>('/api/v1/tasks', input)
  TaskRecordSchema.shape.id.parse(ticket?.id)
  return ticket
}

export const taskCreationUnconfirmed = (error: unknown): boolean => {
  if (error instanceof AuthSessionApiError) return false
  if (!(error instanceof ApiClientError)) return true
  if (error.code === 'UOA_AUTHORIZATION_UNAVAILABLE') return false
  return error.status < 400 || error.status === 408 || error.status === 429 || error.status >= 500
}
