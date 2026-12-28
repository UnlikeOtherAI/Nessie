import { ApiClientError } from '@nessie/client-core'
import { taskEvalProgress, type TaskEvalRecord, type TaskEvalsRecord } from '@nessie/schemas'

/** Task-dialog rendering fixture for Evals; durable writes and reach are proven separately against Postgres. */
export const createEvalsFixture = (taskId: string, params: URLSearchParams) => {
  let refuseRead = params.get('evals') === 'recovery'
  let refuseAdd = refuseRead
  let refuseDescription = params.get('evals') === 'edits'
  let refuseLinks = params.get('evals') === 'links'
  let evals: TaskEvalRecord[] = refuseRead || refuseDescription || refuseLinks ? [{
    id: '81000000-0000-4000-8000-000000000000', title: 'Earlier check', description: '',
    links: [], checked: false, checkedAt: null,
  }] : []
  let count = 0
  const path = `/api/v1/tasks/${taskId}/evals`
  const read = (): TaskEvalsRecord => ({
    taskId: taskId as TaskEvalsRecord['taskId'],
    evals: evals.map((entry) => ({ ...entry, links: entry.links.map((link) => ({ ...link })) })),
    progress: taskEvalProgress(evals),
  })
  return {
    handles: (route: string) => route === path,
    get: () => {
      if (refuseRead) {
        refuseRead = false
        throw new ApiClientError('Evals unavailable', 'UNAVAILABLE', 503)
      }
      return read()
    },
    mutate: async (method: string, route: string, body?: Record<string, unknown>) => {
      if (route !== path || method !== 'PATCH' || !body) throw new Error('Unexpected evals fixture call')
      const target = evals.find((entry) => entry.id === body.evalId)
      switch (body.action) {
        case 'add':
          if (refuseAdd) {
            refuseAdd = false
            if (params.has('holdEval')) {
              await new Promise<void>(resolve => { Object.assign(window, { releaseEval: resolve }) })
            }
            throw new ApiClientError('Evals unavailable', 'UNAVAILABLE', 503)
          }
          count += 1
          evals.push({ id: `81000000-0000-4000-8000-${String(count).padStart(12, '0')}`, title: String(body.title),
            description: String(body.description ?? ''), links: (body.links as TaskEvalRecord['links']) ?? [],
            liveVerification: body.liveVerification as TaskEvalRecord['liveVerification'],
            checked: body.checked === true, checkedAt: body.checked === true ? new Date().toISOString() : null })
          break
        case 'update':
          if (!target) throw new Error('No eval')
          if (refuseLinks && Array.isArray(body.links) && body.links.length) {
            refuseLinks = false
            throw new ApiClientError('Links unavailable', 'UNAVAILABLE', 503)
          }
          if (refuseDescription && typeof body.description === 'string') {
            refuseDescription = false
            throw new ApiClientError('Description unavailable', 'UNAVAILABLE', 503)
          }
          if (typeof body.title === 'string') target.title = body.title
          if (typeof body.description === 'string') target.description = body.description
          if (Array.isArray(body.links)) target.links = body.links as TaskEvalRecord['links']
          if (typeof body.checked === 'boolean') {
            target.checked = body.checked
            target.checkedAt = body.checked ? target.checkedAt ?? new Date().toISOString() : null
          }
          break
        case 'reorder':
          evals = (body.evalIds as string[]).map((id) => evals.find((entry) => entry.id === id)!)
          break
        case 'remove':
          evals = evals.filter((entry) => entry.id !== body.evalId)
          break
        default: throw new Error('Unexpected evals fixture action')
      }
      return read()
    },
  }
}
