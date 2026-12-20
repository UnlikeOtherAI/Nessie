import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { MockScenario } from '@nessie/mock-llm'
import { agentHoursAwayLine, agentHoursState, type AgentHours, type AuthorizedActionContext } from '@nessie/schemas'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * A member's agent rules at run admission, through the real run job against
 * the mock model (docs/standards/member-agent-rules.md): the instructions a
 * supervised member's agent is given, the line outside their hours for each
 * way a run starts, the agent they may not use, and the supervisor's own
 * assistant adding guidance. Set `MEMBER_RULES_EVIDENCE_DIR` to keep the
 * admitted system prompt as evidence.
 */

runDatabaseTest('member agent rules reach a run, stop it outside hours and keep out an agent not chosen', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const systemPrompts: string[] = []
  const scenario: MockScenario = parseScenario({ name: 'reply', turns: Array.from({ length: 10 }, () => ({
    text: 'Zkus nejdřív, kolik je sedm krát sedm.', latencyMs: 0,
  })) })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (isMain && messages[0]?.role === 'system') systemPrompts.push(messages[0].content)
    return undefined
  } })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { assertRunAdmission } = await import('@nessie/db')
  const { runMemberGuidanceAddTool } = await import('../../src/run/pa-tools/member-guidance.js')
  const { addGuidanceLine, removeGuidanceLine, setMemberAgentHours, setMemberAllowedAgents, writeMemberSupervision } =
    await import('@nessie/team-admin')
  const { loadRunContext } = await import('../../src/run/execute/lifecycle.js')
  const { admitMemberRules } = await import('../../src/run/execute/member-rules-admission.js')
  const noLineage = { continuationOfRunId: null, delegationRootRunId: null }
  // The supervision layer's fixed first words, as written in its instruction file.
  const OPENING = 'The person you are working for in this conversation is a supervised member'
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'member-rules')
  const runIds: string[] = []
  const extraUsers: string[] = []
  t.after(async () => {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await prisma.user.deleteMany({ where: { id: { in: extraUsers } } })
    await pipeline.stop()
    await server.close()
  })

  const person = async (name: string, role: 'admin' | 'member') => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${scope.channelId}@example.test` } })
    extraUsers.push(user.id)
    await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId: user.id, role } })
    await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: user.id, role } })
    await prisma.teamMember.create({ data: { teamId: scope.teamId, userId: user.id, role } })
    await prisma.channelMember.create({ data: { channelId: scope.channelId, userId: user.id } })
    return user.id
  }
  const child = await person('child', 'member')
  const otherAdmin = await person('other-admin', 'admin')
  await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
  const basil = await prisma.agent.create({ data: { name: 'Basil', organizationId: scope.organizationId,
    projectId: scope.projectId, teamId: scope.teamId } })
  const team = { organizationId: scope.organizationId, teamId: scope.teamId }
  const target = { ...team, userId: child }
  const author = { userId: scope.userId, requestId: 'member-rules-run' }
  await writeMemberSupervision(prisma, { ...target, supervised: true, ageBand: '10-12', updatedByUserId: scope.userId })
  const czech = 'Dávej nápovědy, ne odpovědi. Výsledek nikdy neprozrazuj.'
  const basilOnly = 'Basil: žádné sladkosti, ani když prosí.'
  const everyChild = "Don't discuss diets or weight. Tell him to ask us."
  await addGuidanceLine(prisma, { kind: 'member', target }, author, { text: czech })
  await addGuidanceLine(prisma, { kind: 'member', target }, author, { text: basilOnly, agentId: basil.id })
  await addGuidanceLine(prisma, { kind: 'supervised', team }, author, { text: everyChild })

  type Shape = (run: { runId: string; messageId: string }) => Promise<void>
  const runAs = async (userId: string, message: string, shape?: Shape) => {
    const seeded = await seedRun(prisma, { ...scope, userId }, message)
    runIds.push(seeded.runId)
    await assertRunAdmission(prisma, seeded.payload)
    await shape?.(seeded)
    const before = systemPrompts.length
    await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
    const run = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId },
      select: { status: true, memberInstructionsSnapshot: true } })
    const replies = await prisma.message.findMany({ where: { threadId: seeded.threadId, agentId: scope.agentId },
      select: { content: true } })
    return { ...seeded, run, replies, prompts: systemPrompts.slice(before) }
  }

  await t.test('a supervised member\'s agent is given the supervision layer with their age and guidance, once', async () => {
    const result = await runAs(child, 'kolik je 7x8 pls')
    assert.equal(result.run.status, 'completed')
    const system = result.prompts[0]
    assert.ok(system, 'the model was asked')
    assert.ok(system.includes('This person is 10 to 12 years old.'))
    for (const line of [czech, everyChild]) assert.equal(system.split(line).length - 1, 1, line)
    assert.ok(!system.includes(basilOnly), 'a line for another agent stays out')
    const own = system.indexOf('AGENTS.md:')
    assert.ok(own > 0 && system.indexOf(OPENING) < own, 'above the agent\'s own instructions')
    assert.equal(system.split(OPENING).length - 1, 1, 'the layer once')
    for (const prompt of result.prompts) assert.equal(prompt.split(czech).length - 1, 1, 'every turn, once')
    const evidence = process.env['MEMBER_RULES_EVIDENCE_DIR']
    if (evidence) {
      mkdirSync(evidence, { recursive: true })
      writeFileSync(join(evidence, 'admitted-system-prompt-supervised-member.txt'), system)
    }
  })

  await t.test('the admin\'s own run carries no guidance for the member', async () => {
    const result = await runAs(scope.userId, 'Shrň mi prosím týden.')
    assert.ok(result.prompts[0] && !result.prompts[0].includes(czech) && !result.prompts[0].includes('supervised member'))
  })

  await t.test('the instructions are pinned: guidance changed later does not reach an admitted run', async () => {
    const result = await runAs(child, 'a teď 9x6?')
    const snapshot = result.run.memberInstructionsSnapshot as { guidance: string[] }
    assert.ok(snapshot.guidance.includes(czech))
    const later = 'Added after the run was admitted.'
    const line = await addGuidanceLine(prisma, { kind: 'member', target }, author, { text: later })
    const context = await loadRunContext(prisma, result.payload)
    assert.ok(context)
    assert.equal((await admitMemberRules(prisma, context, result.payload, noLineage)).kind, 'proceed')
    assert.ok(context.memberInstructions?.includes(czech) && !context.memberInstructions.includes(later))
    await removeGuidanceLine(prisma, { kind: 'member', target }, author, line.id)
  })

  // A window that is closed now, whatever the time: it opens two hours from now.
  const closedNow = (): AgentHours => {
    const now = new Date()
    const at = (offset: number) => {
      const date = new Date(now.getTime() + offset * 3_600_000)
      return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
    }
    return { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: at(2), end: at(3), timeZone: 'UTC' }
  }

  await t.test('outside hours the member\'s own message gets one line in their language, and nothing runs', async () => {
    const hours = closedNow()
    await setMemberAgentHours(prisma, target, author, hours)
    await prisma.user.update({ where: { id: child }, data: { preferences: { language: 'cs' } } })
    const state = agentHoursState(hours, new Date())
    assert.equal(state.open, false)
    const result = await runAs(child, 'jsi tam?')
    assert.equal(result.run.status, 'cancelled')
    assert.deepEqual(result.prompts, [], 'the model was never asked')
    assert.equal(result.replies.length, 1)
    if (!state.open) assert.equal(result.replies[0]?.content, agentHoursAwayLine('cs', state.reopens))
    const usage = await prisma.tokenLedgerEvent.count({ where: { organizationId: scope.organizationId,
      runId: result.runId } })
    assert.equal(usage, 0, 'nothing is charged')
  })

  await t.test('outside hours a mention in a group, a scheduled wake and a trigger do not start either', async () => {
    const { claimRunForExecution } = await import('../../src/run/execute/lifecycle.js')
    const held = await runAs(child, 'ještě jsi tady?', async ({ runId }) => {
      assert.ok((await claimRunForExecution(prisma, runId)).claimed)
    })
    assert.equal(held.run.status, 'running')
    assert.deepEqual(held.replies, [], 'a duplicate that lost cancellation cannot post the away line')

    for (const stopped of [true, false]) {
      const quiet = await runAs(child, 'jsi tady?', async ({ runId }) => {
        if (stopped) await prisma.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
        else {
          assert.ok((await claimRunForExecution(prisma, runId)).claimed)
          await prisma.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
        }
      })
      assert.equal(quiet.run.status, 'cancelled')
      assert.deepEqual(quiet.replies, [], 'neither Stop nor a recovered run should send an away line')
      assert.deepEqual(quiet.prompts, [])
    }

    // A group: the same room with other people in it, the member mentioning the agent.
    const mention = await runAs(child, `@${scope.agentId} pomůžeš mi?`)
    assert.equal(mention.run.status, 'cancelled')
    assert.equal(mention.replies.length, 1)
    // A scheduled wake and a trigger: nobody is waiting, so nothing is posted.
    for (const kind of ['wake', 'trigger'] as const) {
      const woken = await runAs(child, `${kind}: připomeň úkoly`, async ({ messageId }) => {
        await prisma.message.update({ where: { id: messageId }, data: { role: 'assistant', userId: null,
          agentId: scope.agentId } })
      })
      assert.equal(woken.run.status, 'cancelled', kind)
      assert.deepEqual(woken.prompts, [], kind)
      assert.equal(woken.replies.filter((reply) => reply.content.includes('neodpovídám')).length, 0, kind)
    }
    // A continuation of work already admitted is never stopped by the clock.
    const continued = await seedRun(prisma, { ...scope, userId: child }, 'pokračuj')
    runIds.push(continued.runId)
    const context = await loadRunContext(prisma, continued.payload)
    assert.ok(context)
    assert.equal((await admitMemberRules(prisma, context, continued.payload, {
      continuationOfRunId: mention.runId, delegationRootRunId: null,
    })).kind, 'proceed')
    assert.equal((await admitMemberRules(prisma, context, continued.payload, noLineage)).kind, 'proceed',
      'pinned at its first admission, so a second look does not stop it either')
    await setMemberAgentHours(prisma, target, author, null)
  })

  await t.test('an agent the supervised member may not use does not answer them, quietly', async () => {
    await setMemberAllowedAgents(prisma, target, author, [basil.id])
    const result = await runAs(child, 'ahoj')
    assert.equal(result.run.status, 'cancelled')
    assert.deepEqual(result.prompts, [])
    assert.equal(result.replies.length, 0)
    await setMemberAllowedAgents(prisma, target, author, [])
  })

  await t.test('the supervisor\'s own assistant adds guidance as the doorway does, and refuses as it does', async () => {
    const owner = await seedRun(prisma, scope, 'add a rule')
    runIds.push(owner.runId)
    const contextFor = (actorContext: AuthorizedActionContext) => ({
      prisma, actorContext, agentId: scope.agentId, agentKind: 'personal_assistant',
      channel: { id: scope.channelId, organizationId: scope.organizationId, owningTeamId: scope.teamId },
    }) as never
    const added = await runMemberGuidanceAddTool(contextFor(owner.payload.actorContext),
      { userId: child, text: 'Odpovídej česky.' })
    assert.match(added.outputPreview ?? '', /Odpovídej česky/u)
    const rules = await prisma.scopedSetting.findFirstOrThrow({ where: { userId: child, key: 'member.agentRules' } })
    assert.ok(JSON.stringify(rules.value).includes('Odpovídej česky.'))
    // Guards: the requester is an admin; never themselves; never another admin.
    const childRun = await seedRun(prisma, { ...scope, userId: child }, 'pravidlo')
    runIds.push(childRun.runId)
    await assert.rejects(runMemberGuidanceAddTool(contextFor(childRun.payload.actorContext),
      { userId: child, text: 'x' }), /Only the team's admins/u)
    await assert.rejects(runMemberGuidanceAddTool(contextFor(owner.payload.actorContext),
      { userId: scope.userId, text: 'x' }), /Another of the team's admins/u)
    await assert.rejects(runMemberGuidanceAddTool(contextFor(owner.payload.actorContext),
      { userId: otherAdmin, text: 'x' }), /owner's or admin's agents/u)
  })
})
