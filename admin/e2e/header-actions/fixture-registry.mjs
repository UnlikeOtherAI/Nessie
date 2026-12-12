import { createDashboardHeaderFixture } from './dashboard-fixture.mjs'
import { createBoardHeaderFixture } from './board-fixture.mjs'
import { createReadCacheFixtures } from '../read-cache/fixtures.mjs'
import { createMailCrmHeaderFixture } from './mail-crm-fixture.mjs'
import { createPlatformHeaderFixture } from './platform-fixture.mjs'
import { createAgentHeaderFixture } from './agent-fixture.mjs'
import { createWorkflowHeaderFixture } from './workflow-fixture.mjs'
import { createTaskSetHeaderFixture } from './task-set-fixture.mjs'
import { createChannelHeaderFixture } from './channel-fixture.mjs'
import { createTriggerHeaderFixture } from './trigger-detail-fixture.mjs'

/** Each case renders its owning SPA page, never an authored descriptor imitation. */
export const createHeaderFixture = async (selection = { family: 'dashboard' }) => {
  switch (selection.family) {
    case 'dashboard': return createDashboardHeaderFixture(selection)
    case 'channel': return createChannelHeaderFixture(selection)
    case 'board': return createBoardHeaderFixture(selection)
    case 'shell': {
      const fixture = createReadCacheFixtures({ navigationStyle: 'classic' })
      return { ...fixture, path: '/channels', respond: async (route, request = route.request()) => {
        const path = new URL(request.url()).pathname
        // No fixture avatar: 404 takes the real initials fallback; 204 creates an empty image blob.
        if (path.startsWith('/api/v1/identity/users/') && path.endsWith('/avatar')) {
          return route.fulfill({ status: 404, body: '' })
        }
        // A team with no rooms stays on Channels, whose native shell includes Account.
        if (selection.empty && path === '/api/v1/messaging/channels') {
          return route.fulfill({ json: { data: [] } })
        }
        return fixture.respond(route, request)
      } }
    }
    case 'mail': case 'crm': return createMailCrmHeaderFixture(selection)
    case 'skills': return createPlatformHeaderFixture(selection)
    case 'agents': return createAgentHeaderFixture(selection)
    case 'workflow': return createWorkflowHeaderFixture(selection)
    case 'task-set': return createTaskSetHeaderFixture(selection)
    case 'trigger': return createTriggerHeaderFixture(selection)
    default: throw new Error(`Unknown native header family: ${selection.family}`)
  }
}
