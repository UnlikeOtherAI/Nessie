import assert from 'node:assert/strict'
import test from 'node:test'
import { verifiedApprovalKeys } from '../src/dev-t3-subagents.js'

const PARENT = {
  projectId: 'proj-1',
  threadId: 'parent-1',
  latestRunId: 'run-parent',
  activeRunId: 'run-parent',
}

test('verifiedApprovalKeys detects child subagent approval_request, user_input_request, and secret_request even when child activeRunId is null', async () => {
  const child = {
    projectId: 'proj-1',
    threadId: 'thread:delegated-task:child-1',
    parentThreadId: 'parent-1',
    relationshipToParent: 'subagent',
  }
  const read = async (threadId: string, itemId?: string) => {
    if (threadId === PARENT.threadId && itemId === 'turn-item:delegated-task:child-1') {
      return {
        hasMore: false,
        nextPosition: 1,
        thread: {
          ...PARENT, archived: false, settled: false, pendingRequestCount: 0,
        },
        items: [{
          itemId: 'turn-item:delegated-task:child-1',
          subagentId: 'node:delegated-task:child-1',
          type: 'subagent',
          sourceThreadId: PARENT.threadId,
          visibility: 'local',
          runId: 'run-parent',
          status: 'running',
        }],
      }
    }
    assert.equal(threadId, child.threadId)
    return {
      hasMore: false,
      nextPosition: 3,
      thread: {
        ...child,
        archived: false,
        settled: false,
        pendingRequestCount: 3,
        activeRunId: null,
        latestRunId: 'child-run-1',
      },
      items: [
        { itemId: 'req-approval', type: 'approval_request', sourceThreadId: child.threadId, visibility: 'local', runId: 'child-run-1', status: 'pending' },
        { itemId: 'req-question', type: 'user_input_request', sourceThreadId: child.threadId, visibility: 'local', runId: 'child-run-1', status: 'waiting' },
        { itemId: 'req-secret', type: 'secret_request', sourceThreadId: child.threadId, visibility: 'local', runId: 'child-run-1', status: 'pending' },
        // Inherited or wrong-run items must remain excluded.
        { itemId: 'req-inherited', type: 'user_input_request', sourceThreadId: child.threadId, visibility: 'inherited', runId: 'child-run-1', status: 'pending' },
        { itemId: 'req-old', type: 'secret_request', sourceThreadId: child.threadId, visibility: 'local', runId: 'child-run-0', status: 'pending' },
      ],
    }
  }
  const keys = await verifiedApprovalKeys(PARENT, [child], read)
  assert.equal(keys.length, 3, 'all three local current-run child request types produce wake keys')
  assert.equal(new Set(keys).size, 3)
})
