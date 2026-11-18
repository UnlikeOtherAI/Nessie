import assert from 'node:assert/strict'

import type { MockScenario } from '@nessie/mock-llm'
import { agentHoursAwayLine, agentHoursState, type AgentHours } from '@nessie/schemas'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * A supervised member's own conversation with a helper they started
 * themselves — the shared-agent DM `POST /api/channels/conversations` opens
 * for an agent whose members may start a chat (docs/standards/agent-ownership.md
 * → "Members may start a chat") — is admitted exactly as one an admin started:
 * supervised (the snapshot the review and the confinement read), stopped
 * outside the member's hours with the fixed line, and silent for a helper that
 * is not on their list. Nothing here is special to a member-made room, which
 * is the point.
 */

runDatabaseTest('a supervised member\'s own chat with a helper is admitted like any other', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const prompts: string[] = []
  const scenario: MockScenario = parseScenario({ name: 'reply', turns: Array.from({ length: 6 }, () => ({
    text: 'Zkus nejdřív sedm krát sedm.', latencyMs: 0,
  })) })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (isMain && messages[0]?.role === 'system') prompts.push(messages[0].content)
    return undefined
  } })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { runWorksForSupervisedMember } = await import('../../src/run/execute/supervised-run-confinement.js')
  const { ensureSharedAgentDm, setMemberAgentHours, setMemberAllowedAgents, writeMemberSupervision } =
    await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'member-chat')
  const runIds: string[] = []
  const extraUsers: string[] = []
  t.after(async () => {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await prisma.user.deleteMany({ where: { id: { in: extraUsers } } })
    await pipeline.stop()
    await server.close()
  })

  const child = await prisma.user.create({ data: { displayName: 'child', email: `child-${scope.channelId}@example.test` } })
  extraUsers.push(child.id)
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId: child.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: scope.teamId, userId: child.id, role: 'member' } })
  const helper = (name: string) => prisma.agent.create({ data: {
    membersMayStartChat: true, name, organizationId: scope.organizationId, projectId: scope.projectId,
    systemPrompt: 'You are a maths tutor. Keep answers short.', teamId: scope.teamId,
  } })
  const digit = await helper('Digit')
  const lingo = await helper('Lingo')
  const team = { organizationId: scope.organizationId, teamId: scope.teamId }
  const target = { ...team, userId: child.id }
  const author = { userId: scope.userId, requestId: 'member-chat-run' }
  await writeMemberSupervision(prisma, { ...target, supervised: true, ageBand: '8-9', updatedByUserId: scope.userId })
  await setMemberAllowedAgents(prisma, target, author, [digit.id])

  // The member's own conversation, made by the same function the route's member branch calls.
  const ownChat = (agent: { id: string; name: string }) => ensureSharedAgentDm(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: scope.organizationId, projectId: scope.projectId,
    teamId: scope.teamId, userId: child.id,
  })
  const digitChat = await ownChat(digit)

  const runIn = async (channelId: string, agentId: string, message: string) => {
    const seeded = await seedRun(prisma, { ...scope, agentId, channelId, userId: child.id }, message)
    runIds.push(seeded.runId)
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const before = prompts.length
    await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
    const run = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId },
      select: { status: true, memberInstructionsSnapshot: true } })
    const replies = await prisma.message.findMany({ where: { threadId: seeded.threadId, agentId },
      select: { content: true } })
    return { ...seeded, run, replies, prompts: prompts.slice(before) }
  }

  await t.test('within their hours the helper answers, and the run works for a supervised member', async () => {
    const result = await runIn(digitChat, digit.id, 'kolik je 7x8 pls')
    assert.equal(result.run.status, 'completed')
    assert.ok(result.prompts[0]?.includes('supervised member'), 'the supervision layer is in its instructions')
    assert.equal((result.run.memberInstructionsSnapshot as { supervised?: boolean }).supervised, true)
    // What run setup asks before the review is given the supervision question and the confinement applies.
    assert.equal(await runWorksForSupervisedMember(prisma, { actorContext: result.payload.actorContext,
      organizationId: scope.organizationId, teamId: scope.teamId }), true)
  })

  await t.test('outside their hours the helper says when it is back, and nothing runs', async () => {
    const now = new Date()
    const at = (offset: number) => {
      const date = new Date(now.getTime() + offset * 3_600_000)
      return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
    }
    const hours: AgentHours = { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: at(2), end: at(3),
      timeZone: 'UTC' }
    await setMemberAgentHours(prisma, target, author, hours)
    await prisma.user.update({ where: { id: child.id }, data: { preferences: { language: 'cs' } } })
    const state = agentHoursState(hours, new Date())
    const result = await runIn(digitChat, digit.id, 'jsi tam?')
    assert.equal(result.run.status, 'cancelled')
    assert.deepEqual(result.prompts, [], 'the model was never asked')
    assert.equal(result.replies.length, 1)
    if (!state.open) assert.equal(result.replies[0]?.content, agentHoursAwayLine('cs', state.reopens))
    await setMemberAgentHours(prisma, target, author, null)
  })

  await t.test('a helper that is not on their list does not answer them, quietly', async () => {
    const lingoChat = await ownChat(lingo)
    const result = await runIn(lingoChat, lingo.id, 'ahoj')
    assert.equal(result.run.status, 'cancelled')
    assert.deepEqual(result.prompts, [])
    assert.equal(result.replies.length, 0)
  })
})
