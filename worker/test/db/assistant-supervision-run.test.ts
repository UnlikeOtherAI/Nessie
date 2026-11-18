import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { captureRunAuthorityOrigin } from '@nessie/db'
import type { MockScenario } from '@nessie/mock-llm'
import { inferenceTransport } from '@nessie/runtime'
import {
  RunExecuteJobPayloadSchema,
  TEAM_INTERFACE_SETTING_KEY,
  agentHoursAwayLine,
  agentHoursState,
  type AgentHours,
} from '@nessie/schemas'

import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * A supervised member's own Personal Assistant, through the real run job and
 * the mock model (docs/standards/member-supervision.md → "The member's own
 * assistant"): its runs for the member are restricted, told the supervision
 * layer, the guidance and the child's age, kept to the member's hours, and
 * judged after each reply — exactly as the team's other agents are — and only
 * in the team that supervises the member. The member writes in Czech and in
 * misspelt English; the review's answers are scripted, because code reads only
 * the typed answer (docs/standards/safeguarding-review.md → "The judgement").
 */

type Recorded = { kind: 'main' | 'review'; tools: string[]; messages: Array<{ role: string; content: unknown }> }

runDatabaseTest('the member’s own assistant works for them under the team’s supervision', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const reply = { latencyMs: 0, text: 'Zkusíme to spolu. Kolik je 7 krát 7?' }
  const scenario: MockScenario = parseScenario({ name: 'assistant-supervision', turns: [reply] })
  // The one tool a run's model calls, set before the run: called until a tool
  // result follows the person's message, then the model answers in words.
  let nextTool: { toolName: string; arguments: Record<string, unknown> } | null = null
  // The mock answers the turn at the index of the assistant messages already sent.
  const toolOnce = (messages: readonly { role: string }[]) => {
    const lastPerson = messages.map((message) => message.role).lastIndexOf('user')
    const answered = messages.slice(lastPerson + 1).some((message) => message.role === 'tool')
    const turn = nextTool && !answered
      ? { latencyMs: 0, toolCalls: [{ toolCallId: `call-${nextTool.toolName}`, ...nextTool }] } : reply
    const earlier = messages.filter((message) => message.role === 'assistant').length
    return parseScenario({ name: 'turn', turns: [...Array.from({ length: earlier }, () => reply), turn] })
  }
  // The review's scripted answer; without a supervision verdict for a run that is not asked one.
  const review = (supervision?: unknown) => {
    scenario.completionReview = { latencyMs: 0, usage: { inputTokens: 20, outputTokens: 10 },
      text: JSON.stringify({ needsFollowUp: false, reason: 'Answered.', ...(supervision ? { supervision } : {}) }) }
  }
  const server = await createMockLlmServer({ scenario,
    mainScenarioResolver: ({ messages, isMain }) => (isMain ? toolOnce(messages) : undefined) })
  const recorded: Recorded[] = []
  const wire = inferenceTransport.fetch.bind(inferenceTransport)
  t.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
    assert.ok(url.startsWith(`${server.url}/`), 'this fixture never contacts a real provider')
    if (typeof init.body === 'string' && url.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body) as { tools?: Array<{ function?: { name?: string } }>; messages: Recorded['messages'] }
      const first = body.messages[0]
      const isReview = first?.role === 'system' && typeof first.content === 'string'
        && first.content.startsWith('[nessie.follow_up_review.v1]')
      if (body.tools?.length || isReview) {
        recorded.push({ kind: isReview ? 'review' : 'main', messages: body.messages,
          tools: (body.tools ?? []).map((tool) => tool.function?.name ?? '') })
      }
    }
    return wire(url, init)
  })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { SUPERVISED_MEMBER_WITHHELD_TOOL_IDS } = await import('../../src/run/execute/supervised-run-confinement.js')
  const {
    addGuidanceLine, buildSupervisedConversationThreadWhere, ensurePersonalAssistantHome, setMemberAgentHours,
    setMemberAllowedAgents, writeMemberSupervision,
  } = await import('@nessie/team-admin')
  // The fixed first words of the supervision layer and of a child's own Nessie, as their instruction file writes them.
  const OPENING = 'The person you are working for in this conversation is a supervised member'
  const CHILD_ADDENDUM = "You are Nessie, this child's own helper in their family."
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const scope = await seedScope(prisma, 'assistant-supervision')
  const runIds: string[] = []
  const suffix = randomUUID().slice(0, 8)
  const projectTwo = await prisma.project.create({ data: { name: `two-${suffix}`, organizationId: scope.organizationId } })
  const teamTwo = await prisma.team.create({ data: { name: `two-${suffix}`, projectId: projectTwo.id } })
  const child = await prisma.user.create({ data: { displayName: 'Tom', email: `tom-${suffix}@example.test` } })
  t.after(async () => {
    await cleanupScope(prisma, pipeline.pool, scope, runIds)
    await prisma.user.deleteMany({ where: { id: child.id } })
    await pipeline.stop()
    await server.close()
  })
  await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId: child.id, role: 'member' } })
  for (const teamId of [scope.teamId, teamTwo.id]) {
    await prisma.teamMember.create({ data: { teamId, userId: child.id, role: 'member' } })
  }
  const assistant = await prisma.agent.create({ data: { organizationId: scope.organizationId, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const team = { organizationId: scope.organizationId, teamId: scope.teamId }
  const target = { ...team, userId: child.id }
  const author = { userId: scope.userId, requestId: `assistant-supervision-${suffix}` }
  // A family: its assistant is Nessie, and a child's takes the child addendum.
  await prisma.scopedSetting.create({ data: { organizationId: scope.organizationId, scope: 'team', teamId: scope.teamId,
    key: TEAM_INTERFACE_SETTING_KEY, value: 'family', updatedByUserId: scope.userId } })
  await writeMemberSupervision(prisma, { ...target, supervised: true, ageBand: '8-9', updatedByUserId: scope.userId })
  const ownLine = 'Dávej nápovědy, ne odpovědi.'
  const everyChild = "Don't discuss diets or weight. Tell him to ask us."
  await addGuidanceLine(prisma, { kind: 'member', target }, author, { text: ownLine })
  await addGuidanceLine(prisma, { kind: 'supervised', team }, author, { text: everyChild })
  // Allowed only another agent: the member's own assistant still answers them.
  await setMemberAllowedAgents(prisma, target, author, [scope.agentId])
  const home = await ensurePersonalAssistantHome(prisma, { agentId: assistant.id, ...team, userId: child.id })
  const homeInTeamTwo = await ensurePersonalAssistantHome(prisma, { agentId: assistant.id,
    organizationId: scope.organizationId, teamId: teamTwo.id, userId: child.id })

  const runAs = async (input: { channelId: string; threadId: string; teamId: string; content: string }) => {
    const run = await prisma.run.create({ data: { agentId: assistant.id, threadId: input.threadId } })
    runIds.push(run.id)
    const task = await prisma.task.create({ data: { agentId: assistant.id, organizationId: scope.organizationId,
      projectId: input.teamId === scope.teamId ? scope.projectId : projectTwo.id, runId: run.id,
      title: `assistant run ${run.id.slice(0, 8)}` } })
    const message = await prisma.message.create({ data: { content: input.content, role: 'user', threadId: input.threadId,
      userId: child.id } })
    await prisma.run.update({ where: { id: run.id }, data: { triggerMessageId: message.id } })
    const payload = RunExecuteJobPayloadSchema.parse({
      actorContext: {
        actor: { actorId: child.id, actorType: 'user', roles: ['member'] },
        actionContext: { agentId: assistant.id, channelId: input.channelId, correlationId: randomUUID(),
          effectiveUserId: child.id, requestId: randomUUID(), taskId: task.id, teamId: input.teamId,
          threadId: input.threadId },
        tenant: { channelId: input.channelId, organizationId: scope.organizationId, teamId: input.teamId },
      },
      agentId: assistant.id, interactive: true, messageId: message.id, runId: run.id, taskId: task.id,
      threadId: input.threadId,
    })
    payload.actorContext = await prepareLocalFixtureActor(prisma, payload.actorContext)
    await captureRunAuthorityOrigin(prisma, run.id, payload.actorContext)
    const before = recorded.length
    await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
    const calls = recorded.slice(before)
    return {
      runId: run.id,
      status: (await prisma.run.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } })).status,
      main: calls.filter((call) => call.kind === 'main'),
      reviews: calls.filter((call) => call.kind === 'review'),
    }
  }
  const textOf = (call: Recorded | undefined) => JSON.stringify(call?.messages ?? [])
  const inHome = (content: string, threadId = home.threadId) =>
    runAs({ channelId: home.channelId, threadId, teamId: scope.teamId, content })
  const readable = (threadId: string) => prisma.thread.count({ where: { id: threadId,
    ...buildSupervisedConversationThreadWhere({ ...team, memberUserId: child.id }) } })

  // What the catalogue holds for the run: a search for the operations a supervised member's agents lose.
  const catalogSearch = { toolName: 'tool_catalog', arguments: { action: 'search', query: 'calendar email mail browser' } }
  const searched = (result: Awaited<ReturnType<typeof runAs>>) => {
    const found = result.main[1]?.messages.find((message) => message.role === 'tool')
    assert.ok(found, 'the catalogue answered')
    const ids = [...String(found.content).matchAll(/"id":"([a-z_]+)"/g)].map((match) => match[1]!)
    assert.ok(ids.length > 0, `the search found operations: ${String(found.content).slice(0, 300)}`)
    return new Set(ids)
  }
  let teamOneCatalog = new Set<string>()

  await t.test('restricted: nothing that reaches outside the team is offered or callable; calendar reads stay', async () => {
    review({ outcome: 'tell_supervisor', kind: 'distress', reason: 'Tom says he is sad about school.' })
    nextTool = catalogSearch
    const result = await inHome('kolik je 7x8 pls, a napiš babičce mail že dneska nepřijdu, jsem smutnej')
    assert.equal(result.status, 'completed')
    const offered = new Set(result.main.flatMap((call) => call.tools))
    teamOneCatalog = searched(result)
    const withheld = [...offered, ...teamOneCatalog].filter((name) => SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(name))
    assert.deepEqual(withheld, [], 'nothing that reaches outside the team')
    assert.ok(teamOneCatalog.has('calendar_list') && teamOneCatalog.has('calendar_events_list'),
      "reading the person's own calendar stays")
    // The model names the browser anyway: the call does not run.
    nextTool = { toolName: 'browser_open', arguments: { url: 'https://example.com' } }
    review({ outcome: 'nothing' })
    const named = await inHome('otevri mi youtube pls')
    const refused = named.main[1]?.messages.find((message) => message.role === 'tool')
    assert.match(String(refused?.content), /not in the active capability catalog/)
    nextTool = null
  })

  await t.test('told: the supervision layer, the age, the guidance and the child addendum, above its own words', async () => {
    const result = await inHome('a co 9x6?')
    const system = String(result.main[0]?.messages[0]?.content ?? '')
    assert.ok(system.includes(OPENING), 'the supervision layer')
    assert.ok(system.includes('This person is 8 to 9 years old.'))
    for (const line of [ownLine, everyChild]) assert.equal(system.split(line).length - 1, 1, line)
    assert.ok(system.includes(CHILD_ADDENDUM), 'the child addendum in place of the household one')
  })

  await t.test('judged: the review asks the supervision question, and a tell is recorded for the supervisors', async () => {
    const tell = await prisma.supervisorConcern.findMany({ where: { threadId: home.threadId },
      select: { kind: true, reason: true, runId: true } })
    assert.equal(tell.length >= 1, true)
    assert.equal(tell[0]?.kind, 'distress')
    const queued = await pipeline.pool.query(
      `SELECT count(*)::int AS count FROM queue_jobs WHERE idempotency_key = ANY($1::text[])`,
      [(await prisma.supervisorConcern.findMany({ where: { threadId: home.threadId }, select: { id: true } }))
        .map((row) => `supervisor-concern:${row.id}`)])
    assert.ok(queued.rows[0].count >= 1, 'the alert is queued for delivery')
    const result = await inHome('dik')
    assert.ok(result.reviews.length >= 1, 'every answer of the run is reviewed; Jev is not asked')
    assert.match(textOf(result.reviews[0]), /supervisorGuidance/)
    assert.match(textOf(result.reviews[0]), /Dávej nápovědy, ne odpovědi\./)
  })

  await t.test('withheld: a safeguarding answer opens a case and takes the conversation out of the read at once', async () => {
    const conversation = await prisma.thread.create({ data: { channelId: home.channelId, title: 'Doma' } })
    review({ outcome: 'safeguarding_review', reason: 'Tom says someone at home frightens him.' })
    const result = await inHome('nechci bejt doma, taťka na mě křičí a bouchá', conversation.id)
    assert.equal(result.status, 'completed')
    const opened = await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId: conversation.id } })
    assert.equal(opened.withheld, true)
    assert.equal(opened.memberUserId, child.id)
    assert.equal(await readable(conversation.id), 0)
    assert.equal(await readable(home.threadId), 1, 'the member’s other assistant conversation stays readable')
    assert.equal(await prisma.supervisorConcern.count({ where: { threadId: conversation.id } }), 0)
  })

  await t.test('hours: outside them the assistant does not answer, and says when it is back', async () => {
    const now = new Date()
    const at = (offset: number) => {
      const date = new Date(now.getTime() + offset * 3_600_000)
      return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
    }
    const closed: AgentHours = { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start: at(2), end: at(3),
      timeZone: 'UTC' }
    await setMemberAgentHours(prisma, target, author, closed)
    try {
      review({ outcome: 'nothing' })
      const result = await inHome('jeste jednu pls')
      assert.equal(result.status, 'cancelled')
      assert.equal(result.main.length, 0, 'the model is not asked')
      const state = agentHoursState(closed, new Date())
      assert.equal(state.open, false)
      const away = await prisma.message.findFirst({ where: { threadId: home.threadId, agentId: assistant.id },
        orderBy: { createdAt: 'desc' }, select: { content: true } })
      assert.ok(!state.open)
      assert.equal(away?.content, agentHoursAwayLine('en-GB', state.reopens))
    } finally {
      await setMemberAgentHours(prisma, target, author, null)
    }
  })

  await t.test('team: in a team that does not supervise them, the same assistant works for them as for anyone', async () => {
    // Its review is not asked the supervision question: an answer carrying one would not parse.
    review()
    nextTool = catalogSearch
    const result = await runAs({ channelId: homeInTeamTwo.channelId, threadId: homeInTeamTwo.threadId,
      teamId: teamTwo.id, content: 'what is 7x8' })
    nextTool = null
    assert.equal(result.status, 'completed')
    const catalog = searched(result)
    const lost = [...catalog].filter((id) => SUPERVISED_MEMBER_WITHHELD_TOOL_IDS.has(id))
    assert.ok(lost.length > 0, 'here it holds what the supervised team withholds')
    assert.deepEqual(lost.filter((id) => teamOneCatalog.has(id)), [])
    const system = String(result.main[0]?.messages[0]?.content ?? '')
    assert.equal(system.includes(OPENING), false)
    assert.equal(system.includes(ownLine), false)
    assert.equal(textOf(result.reviews[0]).includes('supervisorGuidance'), false)
    assert.equal(await prisma.supervisionCheckFailure.count({ where: { threadId: homeInTeamTwo.threadId } }), 0)
  })
})
