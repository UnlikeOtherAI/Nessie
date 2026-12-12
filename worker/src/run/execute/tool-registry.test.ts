import assert from 'node:assert/strict'
import test from 'node:test'

import { loadToolSelection } from './tool-registry.js'

test('run selection wins over thread and agent and retains dynamic operation IDs', async () => {
  const prisma = {
    toolRegistryEntry: {
      upsert: async () => ({}),
      findMany: async () => [{ toolId: 'web_search' }, { toolId: 'kb_search' }],
    },
    operationReceipt: {
      findMany: async () => [
        { payload: { runId: 'run-1', threadId: 'thread-1', agentId: 'agent-1', toolIds: ['web_search', 'mcp:app:read', 'executor_browser_open'] } },
        { payload: { runId: null, threadId: 'thread-1', agentId: 'agent-1', toolIds: ['kb_search'] } },
        { payload: { runId: null, threadId: null, agentId: 'agent-1', toolIds: ['kb_search'] } },
      ],
    },
  }
  const result = await loadToolSelection(prisma as never, {
    channel: { organizationId: 'org-1' }, run: { id: 'run-1', threadId: 'thread-1' },
    agent: { id: 'agent-1' },
  } as never)
  assert.deepEqual([...result.allowedBuiltinIds], ['web_search'])
  assert.deepEqual([...result.selectedOperationIds!],
    ['web_search', 'mcp:app:read', 'executor_browser_open'])
})
