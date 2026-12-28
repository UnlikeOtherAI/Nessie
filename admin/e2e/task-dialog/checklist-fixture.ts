import { ApiClientError } from '@nessie/client-core'
import type { TaskChecklistRecord } from '@nessie/schemas'

/** Task-dialog rendering fixture; durable permissions/writes are proven separately against Postgres. */
export const createChecklistFixture = (taskId: string, scenario?: string | null) => {
  const empty = (title: string): TaskChecklistRecord => ({
    id: '80000000-0000-4000-8000-000000000001', taskId: taskId as TaskChecklistRecord['taskId'], title, steps: [],
  })
  let refuseRename = scenario === 'edits'
  let refuseAdd = scenario === 'edits'
  let checklist: TaskChecklistRecord | null = scenario === 'filled' || scenario === 'edits' ? {
    ...empty('Review notes'),
    steps: [{ id: '80000000-0000-4000-8000-000000000002', key: 'review', title: 'Read the draft',
      instructions: '', result: 'Minor edits', completedAt: '2026-12-27T08:00:00.000Z' }],
  } : null
  let refuseRead = scenario === 'recovery'
  let refuseCreate = scenario === 'recovery'
  let count = 0
  const path = `/api/v1/tasks/${taskId}/checklist`
  return {
    handles: (route: string) => route === path,
    get: () => {
      if (refuseRead) {
        refuseRead = false
        throw new ApiClientError('Checklist unavailable', 'UNAVAILABLE', 503)
      }
      return structuredClone(checklist)
    },
    mutate: (method: string, route: string, body?: Record<string, unknown>) => {
      if (route !== path) throw new Error('Unexpected checklist fixture path')
      if (method === 'POST') {
        if (refuseCreate) {
          refuseCreate = false
          throw new ApiClientError('Checklist unavailable', 'UNAVAILABLE', 503)
        }
        checklist = empty(String(body?.title))
        return structuredClone(checklist)
      }
      if (!checklist) throw new Error('No checklist')
      if (body?.action === 'rename' && refuseRename) {
        refuseRename = false
        throw new ApiClientError('Rename unavailable', 'UNAVAILABLE', 503)
      }
      if (body?.action === 'add' && refuseAdd) {
        refuseAdd = false
        throw new ApiClientError('Add unavailable', 'UNAVAILABLE', 503)
      }
      const step = checklist.steps.find((entry) => entry.key === body?.stepKey)
      switch (body?.action) {
        case 'rename': checklist.title = String(body.title); break
        case 'add':
          count += 1
          checklist.steps.push({ id: `80000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
            key: `step-${count}`, title: String(body.title), instructions: String(body.instructions ?? ''),
            completedAt: null, result: null })
          break
        case 'update':
          if (!step) throw new Error('Missing step')
          if (body.title !== undefined) step.title = String(body.title)
          if (body.instructions !== undefined) step.instructions = String(body.instructions)
          if (body.result !== undefined) step.result = body.result as string | null
          if (body.completed !== undefined) step.completedAt = body.completed ? new Date().toISOString() : null
          break
        case 'reorder':
          checklist.steps = (body.stepKeys as string[]).map((key) =>
            checklist!.steps.find((entry) => entry.key === key)!)
          break
        case 'remove': checklist.steps = checklist.steps.filter((entry) => entry.key !== body.stepKey); break
        case 'delete': checklist = null; break
        default: throw new Error('Unexpected checklist fixture action')
      }
      return checklist ? { ...checklist, steps: checklist.steps.map((entry) => ({ ...entry })) } : null
    },
  }
}
