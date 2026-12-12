import {
  AgentRecordSchema, AgentTriggerRecordSchema, ExecutorRecordResponseSchema, ProjectDirectoryEntrySchema,
} from '@nessie/schemas'

const timestamp = '2026-10-02T10:00:00.000Z'
const uid = (index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
const records = (make) => Array.from({ length: 31 }, (_, index) => make(index))

const agents = AgentRecordSchema.array().parse(records((index) => ({
  id: uid(index), name: `Agent ${index + 1}`, role: 'assistant', status: 'idle', visibility: 'team',
  agentKind: 'shared', channelIds: [], createdAt: timestamp, updatedAt: timestamp,
  lastActivityAt: timestamp, systemManaged: false, ownerUserId: null, owner: null,
  todosEnabled: false, provider: 'test',
})))
const triggers = AgentTriggerRecordSchema.array().parse(records((index) => ({
  id: uid(index), name: `Trigger ${index + 1}`, status: 'active', type: 'manual', config: {},
  enabled: true, createdAt: timestamp, updatedAt: timestamp,
})))
const computers = ExecutorRecordResponseSchema.array().parse(records((index) => ({
  id: uid(index), label: `Computer ${index + 1}`, authorizationRevision: 1, status: 'online',
  scope: { kind: 'private', organizationId: uid(999) }, pairedByViewer: true, profiles: [],
  viewerAccess: { kind: 'owner' },
  createdAt: timestamp, updatedAt: timestamp,
})))
const projects = ProjectDirectoryEntrySchema.array().parse(records((index) => ({
  id: uid(index), name: `Project ${index + 1}`, description: 'A project with a clear purpose.',
  visibility: 'public', access: 'limited', members: [],
})))

// Only intercept the paged index. The shell's complete selector catalogues use
// their existing fixtures so this cannot hide a contract mismatch between them.
export const routedIndexRecords = (url) => {
  if (url.pathname === '/api/v1/agents' && url.searchParams.has('listTab')) return agents
  if (url.pathname === '/api/v1/workflows/triggers' && url.searchParams.get('index') === '1') return triggers
  if (url.pathname === '/api/v1/executors' && url.searchParams.get('index') === '1') return computers
  if (url.pathname === '/api/v1/tasks/projects/directory') return projects
  return null
}
