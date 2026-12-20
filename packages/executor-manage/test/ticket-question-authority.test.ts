import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { stampExecutorSessionCommandAuthority, verifyExecutorSessionCommandAuthority } from '../src/executor-session-command-authority.js'

test('both ticket operations recheck the work, computer, role, opt-in and caller team on creation and replay', async () => {
  const sessionId = randomUUID(), executorId = randomUUID(), runId = randomUUID(), teamId = randomUUID()
  const agentId = randomUUID(), organizationId = randomUUID(), workId = randomUUID(), threadId = randomUUID()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { teamId, organizationId }, actionContext: { requestId: 'ticket' } })
  const facts = { ticketQuestions: true as true | undefined, agents: ['claude'], allowedToolCount: 1,
    configDigest: 'sha256:' + 'a'.repeat(64), environmentNames: [], permissionMode: { claude: 'acceptEdits' },
    rootNames: ['repo'], serverName: 'coding-sessions' }
  const binding = { operationKey: 'mcp.call', ticketWorkId: workId, executorId, runId,
    capabilityRevision: { descriptor: { codingSessions: facts } }, executor: { organization: { externalOrgId: null } } }
  const work = { id: workId, agentId, organizationId, projectId: randomUUID(), taskId: randomUUID(), status: 'active', threadId,
    trigger: { enabled: true, status: 'active', agentId } }
  const origin = { executorId, startedAt: new Date().toISOString(), policyId: randomUUID() }
  const db = { executorBinding: { findUnique: async () => binding },
    // The task and its Computer are outside project isolation.
    $queryRaw: async (_sql: TemplateStringsArray, id: string) => [{ id }],
    $executeRaw: async () => 0,
    devTicketIsolation: { count: async () => 0, findUnique: async () => null },
    agentTicketWork: { findUnique: async () => work,
      findFirst: async (query: { where: { sessionIds: { has: string } } }) =>
      query.where.sessionIds.has === sessionId ? { sessionOrigins: { [sessionId]: origin } } : null },
    run: { findUnique: async () => ({ agentId, threadId, triggerMessage: { role: 'system', metadata: {
      ticketWorkKickoff: { workId, events: [{ reason: 'reminder', at: new Date().toISOString(), text: 'Check the session' }] },
    } } }) }, project: { findUnique: async () => ({ teamId, teams: [] }) },
  } as unknown as PrismaClient
  for (const call of [stampExecutorSessionCommandAuthority, verifyExecutorSessionCommandAuthority]) {
    for (const tool of ['session_question_status', 'session_question_answer']) {
      const payload = { owner: { agentId }, args: { server: 'coding-sessions', tool, arguments: { role: 'implementer', sessionId } } }
      const check = (context = actor) => call(db, 'binding', randomUUID(), payload, context)
      await check()
      await assert.rejects(check({ ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }))
      payload.args.arguments.role = 'reviewer'
      await assert.rejects(check())
      payload.args.arguments.role = 'implementer'
      payload.args.arguments.sessionId = randomUUID()
      await assert.rejects(check())
      payload.args.arguments.sessionId = sessionId
      origin.executorId = randomUUID()
      await assert.rejects(check())
      origin.executorId = executorId
      facts.ticketQuestions = undefined
      await assert.rejects(check())
      facts.ticketQuestions = true
      work.trigger.enabled = false
      await assert.rejects(check())
      work.trigger.enabled = true
    }
  }
})
