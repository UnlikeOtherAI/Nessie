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

test('a lost steering response can be retried without a second notice in either launching thread', async () => {
  const rows = new Map<string, string>()
  let interrupt = true
  type Row = { threadId: string; clientMessageId: string; content: string }
  const prisma = {
    devThreadLink: { findMany: async () => [{ agentId: 'agent', runId: 'run', taskId: 'task', title: 'Print' }] },
    run: { findUnique: async () => ({ threadId: 'one' }) },
    agentTicketWork: { findMany: async () => [{ agentId: 'agent', threadId: 'two' }] },
    message: {
      createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true)
        for (const row of data) {
          const key = JSON.stringify([row.threadId, row.clientMessageId])
          if (!rows.has(key)) rows.set(key, row.content)
          if (interrupt) {
            interrupt = false
            throw new Error('reply lost')
          }
        }
      },
    },
  } as unknown as Parameters<typeof recordAgentSteeringNotice>[0]
  const steer = (requestKey: string) => recordAgentSteeringNotice(prisma, {
    source: 't3', organizationId: 'org', teamId: 'team', executorId: 'machine', sessionId: 'session',
    steeredByUserId: 'user', admittedLinkId: 'link', requestKey, message: 'Use recycled paper.',
  })
  await assert.rejects(steer('link/first'), /reply lost/)
  assert.equal(rows.size, 1)
  assert.equal((await steer('link/first')).notifiedThreads, 2)
  await steer('link/first')
  assert.equal(rows.size, 2)
  await steer('link/second')
  assert.equal(rows.size, 4)
})

test('overlapping deliveries store one silent notice per operation in Postgres', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const { withRoutes } = await import('./fixtures/ticket-work-routes.js')
  await withRoutes(async ({ prisma, s }) => {
    const threadId = s.workingRecord.threadId
    const db = {
      devThreadLink: { findMany: async () => [{ agentId: s.cto.id, runId: 'run', taskId: s.working.id }] },
      run: { findUnique: async () => ({ threadId }) },
      agentTicketWork: prisma.agentTicketWork,
      message: prisma.message,
    } as unknown as Parameters<typeof recordAgentSteeringNotice>[0]
    const steer = (key: string) => recordAgentSteeringNotice(db, {
      source: 't3', organizationId: s.organization.id, teamId: s.teamId, executorId: 'machine',
      sessionId: 'session', steeredByUserId: s.editor.id, admittedLinkId: 'link',
      requestKey: 'link/' + key, message: 'Use recycled paper.',
    })
    await Promise.all([steer('first'), steer('first'), steer('second')])
    const notices = await prisma.message.findMany({
      where: { threadId, clientMessageId: { startsWith: 'dev-steer:' } },
      orderBy: { clientMessageId: 'asc' },
    })
    assert.deepEqual(notices.map(row => row.clientMessageId), ['dev-steer:link/first', 'dev-steer:link/second'])
    assert.ok(notices.every(row => row.role === 'system' && (row.metadata as { silent: boolean }).silent))
  })
})
