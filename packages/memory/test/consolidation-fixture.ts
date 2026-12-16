import {
  MemoryConsolidationInferenceOriginSchema,
  MemoryConsolidationSourceSchema,
} from '@nessie/schemas'
import type { Pool } from 'pg'
import type { ConsolidationRunContext, ConsolidationThreadMessage } from '../src/consolidate.js'

type QueryResult = {
  rowCount?: number | null
  rows: Record<string, unknown>[]
}

export const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const PROJECT_ID = '00000000-0000-4000-8000-000000000002'
export const LAUNCH_TEAM_ID = '00000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000004'
export const THREAD_ID = '00000000-0000-4000-8000-000000000005'
export const TASK_ID = '00000000-0000-4000-8000-000000000006'
export const SOURCE_RUN_ID = '00000000-0000-4000-8000-000000000007'
export const PA_AGENT_ID = '00000000-0000-4000-8000-000000000008'
export const USER_ID = '00000000-0000-4000-8000-000000000009'
export const PA_SYSTEM_PROJECT_ID = '00000000-0000-4000-8000-00000000000a'
export const PA_SYSTEM_TEAM_ID = '00000000-0000-4000-8000-00000000000b'
export const OTHER_MESSAGE_ID = '00000000-0000-4000-8000-000000000015'
export const DELETED_MESSAGE_ID = '00000000-0000-4000-8000-000000000016'
export const OTHER_THREAD_ID = '00000000-0000-4000-8000-000000000017'
export const OTHER_THREAD_REPLY_ID = '00000000-0000-4000-8000-000000000018'
/** The team whose channel root holds the assistant's home (`Project.teamId`). */
export const HOME_TEAM_ID = '00000000-0000-4000-8000-00000000000f'
export const SYSTEM_AGENT_ID = '09a86284-7325-5194-8163-0b5d813407f6'
export const SYSTEM_RUN_ID = 'e59b3d88-7a3e-512a-a1a3-cc1680abe674'

export const createPoolStub = (
  handler: (
    sql: string,
    params: unknown[] | undefined,
  ) => QueryResult | Promise<QueryResult>,
): Pool => {
  const query = async (sql: string, params?: unknown[]) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    if (sql.includes("metadata->>'memory_source_forgotten'")) return { rows: [] }
    if (sql.includes('FROM tool_calls') || sql.includes('FROM thought_recalls r JOIN thoughts')) return { rows: [] }
    return handler(sql, params)
  }
  return {
    query,
    connect: async () => ({ query, release: () => undefined }),
  } as unknown as Pool
}

export const origin = MemoryConsolidationInferenceOriginSchema.parse({
  actorId: SYSTEM_AGENT_ID,
  actorType: 'system',
  agentId: SYSTEM_AGENT_ID,
  agentKind: 'system',
  organizationId: ORGANIZATION_ID,
  userId: USER_ID,
  teamId: LAUNCH_TEAM_ID,
  projectId: PROJECT_ID,
  channelId: CHANNEL_ID,
  threadId: THREAD_ID,
  taskId: TASK_ID,
  runId: SYSTEM_RUN_ID,
  requestId: `memory-consolidation:${SOURCE_RUN_ID}`,
  correlationId: 'launch-correlation',
  systemComponent: 'memory-consolidation',
  toolCallId: `memory-consolidation:${SOURCE_RUN_ID}:capture`,
})

export const source = MemoryConsolidationSourceSchema.parse({
  agentId: PA_AGENT_ID,
  organizationId: ORGANIZATION_ID,
  userId: USER_ID,
  teamId: LAUNCH_TEAM_ID,
  projectId: PROJECT_ID,
  channelId: CHANNEL_ID,
  threadId: THREAD_ID,
  taskId: TASK_ID,
})

export const runContext: ConsolidationRunContext = {
  run_id: SOURCE_RUN_ID,
  agent_id: PA_AGENT_ID,
  agent_kind: 'personal_assistant',
  channel_id: CHANNEL_ID,
  channel_visibility: 'public',
  finished_at: '2026-05-31T10:00:00.000Z',
  organization_id: ORGANIZATION_ID,
  owning_team_id: HOME_TEAM_ID,
  project_id: PA_SYSTEM_PROJECT_ID,
  run_status: 'completed',
  task_purpose: 'Plan the beta rollout constraints.',
  task_status: 'done',
  task_title: 'Beta rollout',
  task_project_id: null,
  team_id: PA_SYSTEM_TEAM_ID,
  thread_id: THREAD_ID,
  trigger_message_id: '00000000-0000-4000-8000-00000000000c',
}

export const messages: ConsolidationThreadMessage[] = [
  {
    agent_id: null,
    content: 'We must keep the beta invite-only because support capacity is limited.',
    created_at: '2026-05-31T09:58:00.000Z',
    id: '00000000-0000-4000-8000-00000000000c',
    role: 'user',
    user_id: '00000000-0000-4000-8000-00000000000d',
  },
  {
    agent_id: runContext.agent_id,
    client_message_id: `run-reply:${SOURCE_RUN_ID}`,
    content: 'Plan agreed. The beta will ship Friday and remain invite-only.',
    created_at: '2026-05-31T10:00:00.000Z',
    id: '00000000-0000-4000-8000-00000000000e',
    role: 'assistant',
    user_id: null,
  },
]
