import { AgentRecordSchema } from '@nessie/schemas'
import { createPlatformHeaderFixture } from './platform-fixture.mjs'

/** Actual Agents list/detail with the existing schema-valid Skills fixture agent. */
export const createAgentHeaderFixture = async ({ detail = false, editable = true, privateAgent = false } = {}) => {
  const fixture = await createPlatformHeaderFixture()
  const { state } = fixture
  state.superAdmin = false
  state.role = editable ? 'owner' : 'member'
  state.agent = AgentRecordSchema.parse({ ...state.agent,
    visibility: privateAgent ? 'private' : state.agent.visibility,
    ownerUserId: editable ? state.agent.ownerUserId : '71000000-0000-4000-8000-000000000999' })
  const base = `/api/v1/agents/${state.agent.id}`
  return {
    ...fixture, path: detail ? `/admin/agents/${state.agent.id}` : '/admin/agents',
    respond: async (route, request = route.request()) => {
      const path = new URL(request.url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === base) return json(state.agent)
      if (path === '/api/v1/agents/paused-private-count') return json({ count: 0 })
      if ([`${base}/store`, `${base}/status`, `${base}/mailbox`, `${base}/availability`].includes(path)) return json(null)
      if ([`${base}/triggers`, `${base}/children`].includes(path)) return json([])
      if (path === `${base}/conversations` || path === `${base}/conversation-summaries`) {
        return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      return fixture.respond(route, request)
    },
  }
}
