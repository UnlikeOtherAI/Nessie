import { TaskSetItemRecordSchema, TaskSetProcessorOptionSchema, TaskSetRecordSchema } from '@nessie/schemas'
import { createReadCacheFixtures } from '../read-cache/fixtures.mjs'

const uuid = (n) => `77000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = '2026-10-23T09:00:00.000Z'

/** Actual TaskSetDetailPage; no substituted header or task-set component. */
export const createTaskSetHeaderFixture = ({ state = 'draft', source = false } = {}) => {
  if (!['draft', 'running', 'paused', 'completed'].includes(state)) throw new Error(`Unknown task-set state: ${state}`)
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  const processor = TaskSetProcessorOptionSchema.parse({
    id: 'hosted', label: 'Research model', provider: 'openai', model: 'research',
    source: 'ledger', resourceLabel: null, available: true, reason: null, setupUrl: null,
  })
  let record = TaskSetRecordSchema.parse({
    id: uuid(1), name: 'Delivery research', objective: 'Review each delivery.', instructions: 'Return a short summary.',
    processor: { provider: processor.provider, model: processor.model },
    source: source ? { kind: 'document', pageId: uuid(2), versionId: uuid(3), format: 'csv', selection: { headerRow: 1 } } : null,
    output: { kind: 'journal' }, receiver: null, maxParallelRequests: 1, maxAttempts: 3, search: 'processor',
    status: state, reason: null, createdAt: now, statusChangedAt: now, totalItems: 2,
    completedItems: state === 'completed' ? 2 : 0, skippedItems: 0,
    currentItemId: state === 'running' ? uuid(10) : null, originThreadId: null,
    originMessageId: null, outputPageId: null, deliveryStatus: 'none',
  })
  const items = [0, 1].map((index) => TaskSetItemRecordSchema.parse({
    id: uuid(10 + index), taskSetId: record.id, sequence: index + 1, prompt: `Review delivery ${index + 1}`,
    input: { delivery: index + 1 }, dependencies: [], sourceLocator: source ? `Row ${index + 2}` : null,
    status: state === 'completed' ? 'completed' : state === 'running' && index === 0 ? 'running' : 'pending',
    createdAt: now, statusChangedAt: now, attempts: state === 'draft' ? 0 : 1,
    reason: null, result: state === 'completed' ? 'Delivery reviewed.' : null, outputPageId: null,
  }))
  const writes = []
  const respond = async (route, request = route.request()) => {
    const path = new URL(request.url()).pathname
    const method = request.method()
    const json = (data) => route.fulfill({ json: { data } })
    const page = (data) => route.fulfill({ json: { data,
      meta: { hasMore: false, nextCursor: null, prevCursor: null, total: data.length } } })
    if (path === '/api/v1/tasks/task-sets/processors') return json([processor])
    if (path === '/api/v1/tasks/task-sets') return page([record])
    if (path === `/api/v1/tasks/task-sets/${record.id}/items`) return page(items)
    const item = items.find((row) => path === `/api/v1/tasks/task-sets/${record.id}/items/${row.id}`)
    if (item) return json(item)
    if (path === `/api/v1/tasks/task-sets/${record.id}/actions` && method === 'POST') {
      const body = request.postDataJSON()
      writes.push({ path, method, body })
      const statuses = { start: 'running', resume: 'running', pause: 'paused', cancel: 'cancelled' }
      record = TaskSetRecordSchema.parse({
        ...record, status: statuses[body.action] ?? record.status, currentItemId: null,
      })
      return json(record)
    }
    if (path === `/api/v1/tasks/task-sets/${record.id}`) {
      if (method === 'PATCH') {
        const body = request.postDataJSON()
        writes.push({ path, method, body })
        record = TaskSetRecordSchema.parse({ ...record, ...body })
      }
      return json(record)
    }
    if (path === `/api/v1/knowledge/pages/${uuid(2)}`) return json({
      id: uuid(2), spaceId: uuid(4), title: 'deliveries.csv', kind: 'file', latestVersion: { id: uuid(3) },
    })
    return fallback.respond(route)
  }
  return { respond, path: `/admin/automations/batch-jobs/${record.id}`, writes,
    setup: 'Open the page and wait for Delivery research and the two item rows.' }
}
