import assert from 'node:assert/strict'
import test from 'node:test'
import { createOriginalAuthorityFixture, installOriginalAuthorityEnvironment } from '../original-authority.test-support.js'

import { loadToolSelection } from './tool-registry.js'

installOriginalAuthorityEnvironment()

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const TEAM_ID = '00000000-0000-4000-8000-000000000002'
const PRINCIPAL_ID = '00000000-0000-4000-8000-000000000003'

test('run selection wins over thread and agent and retains dynamic operation IDs', async () => {
  const prisma = {
    toolRegistryEntry: {
      upsert: async ({ where }: { where: { organizationId_teamId_scopeKey_toolId: {
        organizationId: string; teamId: string; toolId: string
      } } }) => {
        assert.equal(where.organizationId_teamId_scopeKey_toolId.organizationId, ORGANIZATION_ID)
        assert.equal(where.organizationId_teamId_scopeKey_toolId.teamId, TEAM_ID)
        return { id: where.organizationId_teamId_scopeKey_toolId.toolId }
      },
      findMany: async () => [{ toolId: 'web_search' }, { toolId: 'kb_search' }],
    },
    temporaryContextSession: {
      findMany: async ({ where }: { where: { runId?: string; threadId?: string; agentId?: string } }) =>
        where.runId ? [{ toolIds: ['web_search', 'mcp:app:read', 'executor_browser_open'] }]
          : where.threadId ? [{ toolIds: ['kb_search'] }] : [{ toolIds: ['kb_search'] }],
    },
  }
  const authority = await createOriginalAuthorityFixture({ organizationId: ORGANIZATION_ID,
    principalId: PRINCIPAL_ID, teamId: TEAM_ID })
  const result = await authority.run(() => loadToolSelection(prisma as never, {
    channel: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    run: { id: '00000000-0000-4000-8000-000000000004', threadId: '00000000-0000-4000-8000-000000000005' },
    agent: { id: '00000000-0000-4000-8000-000000000006' },
  } as never))
  assert.deepEqual([...result.allowedBuiltinIds], ['web_search'])
  assert.deepEqual([...result.selectedOperationIds!],
    ['web_search', 'mcp:app:read', 'executor_browser_open'])
})
