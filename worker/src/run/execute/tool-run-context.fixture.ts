import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { createConsumedSourceSink } from './disclosure-basis.js'
import type { RunContext } from './types.js'

export const ORG_ID = '11111111-1111-4111-8111-111111111111'
export const CHANNEL_ID = '22222222-2222-4222-8222-222222222222'
export const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
export const TEAM_ID = '44444444-4444-4444-8444-444444444444'
export const AGENT_ID = '55555555-5555-4555-8555-555555555555'
export const RUN_ID = '66666666-6666-4666-8666-666666666666'
export const TASK_ID = '77777777-7777-4777-8777-777777777777'
const THREAD_ID = '88888888-8888-4888-8888-888888888888'
export const USER_ID = '99999999-9999-4999-8999-999999999999'
export const EXECUTOR_TOKEN = 'f1111111-1111-4111-8111-111111111111'

export const actorContext = (): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: USER_ID, roles: ['member'] },
  tenant: {
    organizationId: parseOrganizationId(ORG_ID),
    projectId: parseProjectId(PROJECT_ID),
    teamId: parseTeamId(TEAM_ID),
  },
  actionContext: { requestId: 'req-test' },
})

export const runContext = (): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id: AGENT_ID,
    model: null,
    name: 'Test Agent',
    parentAgentId: null,
    provider: null,
    systemPrompt: null,
  },
  boundAgentIds: [],
  channel: {
    id: CHANNEL_ID,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    systemChannelType: null,
    visibility: 'public',
  },
  consumedSources: createConsumedSourceSink(),
  run: { createdAt: new Date(), id: RUN_ID, replyPlacement: null, threadId: THREAD_ID },
  task: { id: TASK_ID },
})
