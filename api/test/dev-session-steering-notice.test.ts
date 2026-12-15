import assert from 'node:assert/strict'
import test from 'node:test'
import { recordAgentSteeringNotice } from '../src/services/dev-session-steering-notice.js'

test('recordAgentSteeringNotice writes one silent system notice per launching agent thread without waking a run', async () => {
  const created: Array<{ threadId: string; role: string; content: string; metadata: Record<string, unknown> }> = []
  const prisma = {
    devThreadLink: {
      findMany: async () => [{
        agentId: 'agent-cto',
        runId: 'run-1',
        taskId: 'task-1',
        title: 'Unify Dev Session Sources',
      }],
    },
    run: {
      findUnique: async () => ({ threadId: 'chan-cto-1' }),
    },
    agentTicketWork: {
      findMany: async () => [{ threadId: 'chan-cto-1', agentId: 'agent-cto' }],
    },
    message: {
      create: async ({ data }: { data: typeof created[number] }) => {
        created.push(data)
        return data
      },
    },
  } as unknown as Parameters<typeof recordAgentSteeringNotice>[0]

  const result = await recordAgentSteeringNotice(prisma, {
    organizationId: 'org-1',
    teamId: 'team-1',
    executorId: 'exec-1',
    sessionId: 't3-thread-1',
    source: 't3',
    steeredByUserId: 'user-ondrej',
    message: 'Make sure we keep the PR open for auto-merge.',
    provider: 'antigravity',
    model: 'gemini-4-neon',
  })

  assert.equal(result.notifiedThreads, 1)
  assert.equal(created.length, 1)
  assert.equal(created[0]?.role, 'system')
  assert.equal(created[0]?.threadId, 'chan-cto-1')
  assert.equal(created[0]?.metadata.silent, true)
  assert.equal(created[0]?.metadata.kind, 'coding_session_steered')
  assert.match(created[0]!.content, /Unify Dev Session Sources/)
  assert.match(created[0]!.content, /antigravity \/ gemini-4-neon/)
  assert.match(created[0]!.content, /keep the PR open/)
})

test('recordAgentSteeringNotice is a no-op when no agent launched the session', async () => {
  let called = 0
  const prisma = {
    devThreadLink: { findMany: async () => [] },
    run: { findUnique: async () => null },
    agentTicketWork: { findMany: async () => [] },
    message: { create: async () => { called += 1 } },
  } as unknown as Parameters<typeof recordAgentSteeringNotice>[0]

  const result = await recordAgentSteeringNotice(prisma, {
    organizationId: 'org-1',
    executorId: 'exec-1',
    sessionId: 'unlinked-thread',
    source: 't3',
    steeredByUserId: 'user-ondrej',
    message: 'Hello',
  })

  assert.equal(result.notifiedThreads, 0)
  assert.equal(called, 0)
})
