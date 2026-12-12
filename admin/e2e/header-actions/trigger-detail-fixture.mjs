import { AgentTriggerRecordSchema } from '@nessie/schemas'
import { createReadCacheFixtures } from '../read-cache/fixtures.mjs'

const id = '44444444-4444-4444-8444-444444444444'
const now = '2026-10-01T09:00:00.000Z'

/** Real TriggerDetailPage states, with authored actions and empty delivery history. */
export const createTriggerHeaderFixture = ({ state = 'active', runEligible = true } = {}) => {
  if (!['active', 'paused', 'error', 'reauthorize'].includes(state)) throw new Error(`Unknown trigger state: ${state}`)
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  const trigger = AgentTriggerRecordSchema.parse({
    id, name: 'Delivery review', description: 'Review completed deliveries.', type: runEligible ? 'manual' : 'ticket_changed',
    status: state === 'reauthorize' ? 'needs_reauthorization' : state,
    enabled: state !== 'paused', config: {}, createdAt: now, updatedAt: now,
  })
  const respond = async (route, request = route.request()) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith(`/api/v1/workflows/triggers/${id}`) && request.method() !== 'GET') return route.fulfill({ status: 409,
      json: { error: { code: 'FIXTURE_READ_ONLY', message: 'This fixture captures header states only.' } } })
    if (path === '/api/v1/workflows/triggers') return route.fulfill({ json: { data: [trigger] } })
    if (path === `/api/v1/workflows/triggers/${id}`) return route.fulfill({ json: { data: trigger } })
    if (path === `/api/v1/workflows/triggers/${id}/history`) return route.fulfill({
      json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } },
    })
    return fallback.respond(route)
  }
  return { respond, path: `/admin/automations/triggers/${id}`, trigger,
    setup: 'Wait for No deliveries yet. before capturing the actual detail header; mutations are outside this fixture.' }
}
