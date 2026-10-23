import { createDashboardFixture, dashboardPath, ids as dashboardIds } from '../dashboard-designer/fixtures.mjs'
import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'
import { createMailCrmHeaderFixture } from './mail-crm-fixture.mjs'
import { createPlatformHeaderFixture } from './platform-fixture.mjs'
import { createAgentHeaderFixture } from './agent-fixture.mjs'
import { createWorkflowHeaderFixture } from './workflow-fixture.mjs'
import { createTaskSetHeaderFixture } from './task-set-fixture.mjs'
import { createTriggerHeaderFixture } from './trigger-detail-fixture.mjs'

/** Each case renders its owning SPA page, never an authored descriptor imitation. */
export const createHeaderFixture = async (selection = { family: 'dashboard' }) => {
  switch (selection.family) {
    case 'dashboard': return { ...createDashboardFixture(), path: dashboardPath }
    case 'channel': return { ...createDashboardFixture({ workspaceChannel: true }),
      path: `/channels/${dashboardIds.channel}/threads/${dashboardIds.thread}` }
    case 'board': return { ...createReadCacheFixtures({ navigationStyle: 'classic' }),
      path: `/projects/${ids.project}/boards/${ids.board}` }
    case 'shell': return { ...createReadCacheFixtures({ navigationStyle: 'classic' }), path: '/channels' }
    case 'mail': case 'crm': return createMailCrmHeaderFixture(selection)
    case 'skills': return createPlatformHeaderFixture(selection)
    case 'agents': return createAgentHeaderFixture(selection)
    case 'workflow': return createWorkflowHeaderFixture(selection)
    case 'task-set': return createTaskSetHeaderFixture(selection)
    case 'trigger': return createTriggerHeaderFixture(selection)
    default: throw new Error(`Unknown native header family: ${selection.family}`)
  }
}
