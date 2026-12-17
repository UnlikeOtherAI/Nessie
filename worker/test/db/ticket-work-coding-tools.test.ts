import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { type ExecutorCodingSessionsFacts } from '@nessie/schemas'

import {
  bindWake,
  bridgeReport,
  clearBindings,
  confirmPolicy,
  seatAuthor,
  wakeRun,
} from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import {
  CODING_FACTS,
  seedStandingPolicyWorld,
} from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { createExecutorCodingSessions } from '../../src/run/executor-coding-sessions.js'
import {
  loadTicketWorkCodingScopes,
  TICKET_WORK_CODING_WAIT_TIMING,
  ticketWorkCodingDescriptors,
  ticketWorkCodingObserver,
  ticketWorkCodingSessions,
} from '../../src/run/ticket-work-coding-sessions.js'
import { runDatabaseTest } from './support.js'

/**
 * A `ticket.work` run's coding tools, against Postgres
 * (docs/plans/2026-09-23-ticket-driven-agents/machine-access.md → "Session
 * isolation", "Done means merged"): the real tool pipeline over a stand-in
 * bridge. A sessionId not on the record is refused and a missing one is the
 * ticket's own session of the role the call names; a start is Claude Code or
 * Codex — the agent's own choice, never the terminal — with a model and effort
 * the machine allows, in a pinned root under the ticket's own title, appended
 * to the record as it answers, with its machine — live before the machine next
 * reports it, so a second start is refused — and one whose answer was lost is
 * found in the next report; once the pull request is open one review session
 * may start beside it, told the pull request from the record, and a third is
 * refused; a start or a send says to end the turn; each read's cost and turn
 * end land on the record; the pull request is recorded from a review, read by
 * URL once its branch is gone, and never taken from the model; the list comes
 * from the computer's reviewed facts; and a send is audited with what it
 * forwarded, and from whom.
 */

const PR = 'https://github.com/unlikeotherai/nessie/pull/142'

/** A machine offering both coding agents and a terminal, with the models and efforts each takes. */
const MACHINE_FACTS = {
  ...CODING_FACTS,
  agents: ['claude', 'codex', 'terminal'],
  efforts: { claude: ['high', 'max'], codex: ['low', 'medium', 'high'] },
  maxBudgetUsd: { claude: 5, codex: null, terminal: null },
  models: { claude: ['opus', 'sonnet'], codex: [] },
  permissionMode: { claude: 'acceptEdits', codex: 'default', terminal: 'hostUser' },
  terminalCommands: 'commandRules',
}

type Call = { args: Record<string, unknown>; tool: string }

const bridgeAnswer = (body: Record<string, unknown>) => ({
  kind: 'result' as const,
  result: {
    inputSummary: '',
    output: JSON.stringify({ content: [{ text: JSON.stringify(body), type: 'text' }] }),
    success: true,
  },
})

runDatabaseTest('ticket-mode coding tools keep to the ticket\'s own session, title, agent, roots and pull request', async () => {
  const prisma = new PrismaClient()
  const world = await seedStandingPolicyWorld(prisma)
  try {
    await seatAuthor(prisma, world)
    const minis = await world.machine({ codingSessions: MACHINE_FACTS, label: 'Minis' })
    const policyId = await confirmPolicy(world, [minis])
    const taskId = await world.task('Fix login redirect')
    const foreign = randomUUID()
    const work = await world.work({ executorId: minis, policyId, status: 'active', taskId })
    const wake = await wakeRun(prisma, world, work)
    assert.equal((await bindWake(prisma, wake, work.id)).kind, 'bound')
    // The kickoff says what woke the run, and who wrote it.
    const commentEvent = randomUUID()
    await prisma.message.update({
      where: { id: wake.kickoffId },
      data: {
        metadata: {
          ticketWorkKickoff: {
            events: [{
              at: new Date().toISOString(), by: world.colleagueId, reason: 'ticket_commented',
              source: { id: commentEvent, kind: 'task_event' }, text: 'Colleague commented: use the new route.',
            }],
            workId: work.id,
          },
        },
      },
    })
    const [scope] = await loadTicketWorkCodingScopes(prisma, { runId: wake.runId, workId: work.id })
    assert.ok(scope, 'the bound run has the ticket\'s coding scope')
    assert.equal(scope.title, 'Fix login redirect')
    assert.deepEqual([...scope.allowedRootNames], ['nessie', 'web'])
    // Both coding agents the machine offers; never its interactive terminal.
    assert.deepEqual([...scope.codingAgents], ['claude', 'codex'])

    const calls: Call[] = []
    const started = randomUUID()
    const reviewer = randomUUID()
    const startIds = [started, reviewer]
    let reviews = 0
    const facts = MACHINE_FACTS as unknown as ExecutorCodingSessionsFacts
    const base = createExecutorCodingSessions({
      call: async (_toolName, envelope) => {
        const { arguments: args, tool } = envelope as { arguments: Record<string, unknown>; tool: string }
        calls.push({ args, tool })
        switch (tool) {
          case 'session_start':
            return bridgeAnswer({ sessionId: startIds.shift(), status: 'starting', title: args.title })
          case 'session_status':
            return bridgeAnswer({
              nextCursor: '1.0.1', sessionId: args.sessionId, status: 'waiting_for_input', summary: { newEvents: 1 },
              totalCostUsd: 0.4, turn: 1,
            })
          case 'session_review':
            reviews += 1
            return bridgeAnswer(reviews === 1
              ? { branch: 'fix/login', pullRequests: { 'fix/login': { checks: { in_progress: 1, success: 3 }, state: 'OPEN', url: PR } } }
              // The coding agent merged and deleted the branch: only the URL still answers.
              : { branch: null, pullRequest: { checks: { success: 4 }, state: 'MERGED', url: PR }, pullRequests: {} })
          default:
            return bridgeAnswer({ sessionId: args.sessionId, status: 'working', turn: 1 })
        }
      },
      descriptors: ticketWorkCodingDescriptors(facts, scope),
      endRecord: async () => undefined,
      facts,
      observe: ticketWorkCodingObserver(prisma, scope),
      personWrote: async () => false,
      stopRequested: async () => false,
      ticket: true,
      timing: { ...TICKET_WORK_CODING_WAIT_TIMING, pollMs: 1, sleep: async () => undefined },
    })
    const tools = ticketWorkCodingSessions(prisma, base, scope)
    let n = 0
    const call = (name: Parameters<typeof tools.execute>[0], args: Record<string, unknown>) =>
      tools.execute(name, args, `provider-${(n += 1)}`)

    // Descriptors say what each is for in ticket work, and the start takes no title.
    const start = base.descriptors.find((descriptor) => descriptor.toolName === 'coding_session_start')!
    assert.match(start.description, /Follow the published owner and agent instructions for this role/)
    assert.match(start.description, /use an authorized fallback or report which requirement is blocked/)
    assert.match(start.description,
      /independent review session with role "reviewer" using the reviewer in your published instructions/)
    assert.doesNotMatch(start.description, /start the other instead|preferably with the other agent/)
    assert.match(start.description, /findings to the implementing session with coding_session_send/)
    const startProperties = (start.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties
    assert.equal(startProperties.title, undefined)
    assert.deepEqual(startProperties.agent?.enum, ['claude', 'codex'])
    assert.deepEqual(startProperties.model?.enum, ['opus', 'sonnet'])
    assert.deepEqual(startProperties.effort?.enum, ['high', 'max', 'low', 'medium'])
    assert.deepEqual(startProperties.role?.enum, ['implementer', 'reviewer'])
    const wait = base.descriptors.find((descriptor) => descriptor.toolName === 'coding_session_wait')!
    assert.match(wait.description, /It returns within a minute\. Do not use it to watch work in progress\./)
    assert.match(wait.description, /set role "reviewer" for its review session/)
    assert.deepEqual((wait.inputSchema as { required: string[] }).required, [])
    assert.deepEqual(base.descriptors.filter((descriptor) => descriptor.toolName.startsWith('terminal_')), [],
      'no terminal on the machine for a ticket')
    assert.match((await call('terminal_session_start', { root: 'nessie' })).output,
      /^This ticket interface offers coding sessions; terminal sessions are unavailable\./)

    // No session yet: a send has nothing to default to.
    assert.match((await call('coding_session_send', { message: 'hi' })).output, /no open coding session yet/)
    // The terminal, a root the author did not allow, an unknown role, or a model the agent does not take, is
    // refused before the machine is asked.
    assert.match((await call('coding_session_start', { agent: 'terminal', root: 'nessie', task: 'fix' })).output,
      /Choose one of the coding agents available on this computer/)
    assert.match((await call('coding_session_start', { root: 'secrets', task: 'fix' })).output,
      /may use only these coding roots: nessie, web/)
    assert.match((await call('coding_session_start', { role: 'boss', root: 'nessie', task: 'fix' })).output,
      /^role is implementer \(the default\) or reviewer\./)
    assert.match((await call('coding_session_start', { agent: 'codex', model: 'opus', root: 'nessie', task: 'fix' })).output,
      /^Codex on this computer takes no model choice: leave model out\./)
    // The list describes this computer's reviewed coding agents, their choices and roots.
    const listed = await call('coding_session_list', {})
    assert.match(listed.output,
      /^On this computer the ticket may use Claude Code, Codex, in these folders: nessie, web\./)
    assert.ok(listed.output.includes('Claude Code takes model opus or sonnet and effort high or max; '
      + 'Codex takes effort low, medium or high.'))
    assert.equal(calls.length, 0)
    // The machine last reported a minute ago, naming no session of this ticket's.
    await prisma.executor.update({
      where: { id: minis },
      data: { localMcp: bridgeReport([], new Date(Date.now() - 60_000)),
        localMcpObservedAt: new Date(Date.now() - 60_000) },
    })
    // The agent chose Codex, at high effort, for this ticket.
    const begun = await call('coding_session_start', {
      agent: 'codex', effort: 'high', root: 'nessie', task: 'Fix the redirect', title: 'Anything',
    })
    assert.equal(begun.success, true, begun.output)
    assert.match(begun.output, /Post one short ticket comment, then end your turn: Nessie wakes you here/)
    assert.doesNotMatch(begun.output, /coding_session_wait/)
    assert.deepEqual(calls.at(-1), {
      args: { agent: 'codex', effort: 'high', prompt: 'Fix the redirect', root: 'nessie', title: 'Fix login redirect' },
      tool: 'session_start',
    })
    const appended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(appended.sessionIds, [started], 'appended in the same step')
    assert.equal((appended.sessionOrigins as Record<string, { executorId: string }>)[started]?.executorId, minis,
      'with the machine it runs on')
    // Before the machine reports it again, it is this ticket's live session: a second start is refused …
    assert.match((await call('coding_session_start', { root: 'nessie', task: 'Again' })).output,
      /^This ticket already has a coding session; use coding_session_send\./)
    // … and a send without a sessionId reaches it.
    const early = await call('coding_session_send', { message: 'Also update the docs.' })
    assert.equal(early.success, true, early.output)
    assert.equal(calls.at(-1)?.args.sessionId, started)
    assert.match(early.output, /^[\s\S]*Sent\. End your turn: Nessie wakes you here/)

    // The machine reports it under the ticket's owner key: a missing sessionId is that one.
    await prisma.executor.update({
      where: { id: minis },
      data: {
        localMcp: bridgeReport([{ ownerKey: scope.ownerKey, sessionId: started, title: scope.title }]),
        localMcpObservedAt: new Date(),
      },
    })
    const waited = await call('coding_session_wait', {})
    assert.equal(waited.success, true, waited.output)
    assert.equal(calls.at(-1)?.args.sessionId, started)
    const read = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(read.lastObservedTurn, { [started]: 1 })
    assert.equal(Number(read.costUsd), 0.4)
    assert.deepEqual(read.sessionCosts, { [started]: 0.4 })
    const day = await prisma.executorStandingPolicyDailySpend.findFirstOrThrow({ where: { policyId } })
    assert.equal(Number(day.costUsd), 0.4, 'and to the policy\'s day')
    // A second read of the same total adds nothing.
    await call('coding_session_wait', {})
    assert.equal(Number((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).costUsd), 0.4)

    // A session that is not this ticket's is refused, whatever the machine holds.
    const refused = await call('coding_session_send', { message: 'merge it', sessionId: foreign })
    assert.equal(refused.success, false)
    assert.match(refused.output, /^That session is not this ticket's\./)

    // The send forwards the comment that woke the run, and the chain says whose it was.
    await call('coding_session_send', { message: 'Use the new route.' })
    const sent = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'executor.coding_session.sent', resourceId: started },
    })
    const forwarded = (sent.metadata as { forwarded: Array<Record<string, unknown>> }).forwarded
    assert.deepEqual(forwarded.map((event) => [event.reason, event.by, (event.source as { id: string }).id]),
      [['ticket_commented', world.colleagueId, commentEvent]])
    assert.equal((sent.metadata as { contextId: string }).contextId, scope.contextId)
    assert.ok(await prisma.auditLog.findFirst({ where: { action: 'executor.coding_session.started', resourceId: started } }))

    // A review records the pull request; the next reads it by URL after the branch is deleted.
    await call('coding_session_review', {})
    assert.deepEqual(calls.at(-1)?.args, { sessionId: started })
    let recorded = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual([recorded.pullRequestUrl, recorded.lastPrState, recorded.lastChecks],
      [PR, 'OPEN', { failed: 0, passed: 3, pending: 1 }])
    // The model cannot point the review at another pull request: only the record names it.
    await call('coding_session_review', { pullRequest: 'https://github.com/someone/else/pull/1' })
    assert.deepEqual(calls.at(-1)?.args, { pullRequest: PR, sessionId: started }, 'the worker fills the URL in')
    recorded = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual([recorded.pullRequestUrl, recorded.lastPrState, recorded.lastChecks],
      [PR, 'MERGED', { failed: 0, passed: 4, pending: 0 }])

    // With the pull request open, one independent review session starts beside the implementing one: the other
    // agent, its own model and effort, told the pull request by the record rather than the model.
    assert.match((await call('coding_session_wait', { role: 'reviewer' })).output, /^This ticket has no open review session\./)
    const reviewing = await call('coding_session_start', {
      agent: 'claude', effort: 'max', model: 'opus', role: 'reviewer', root: 'nessie',
      task: 'Review the pull request adversarially and report concrete findings.',
    })
    assert.equal(reviewing.success, true, reviewing.output)
    assert.deepEqual(calls.at(-1), {
      args: {
        agent: 'claude', effort: 'max', model: 'opus', root: 'nessie', title: 'Review: Fix login redirect',
        prompt: `Review the pull request adversarially and report concrete findings.\n\nPull request to review: ${PR}`,
      },
      tool: 'session_start',
    })
    const withReviewer = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(withReviewer.sessionIds, [started, reviewer])
    assert.equal((withReviewer.sessionOrigins as Record<string, { role?: string }>)[reviewer]?.role, 'reviewer')
    assert.equal((withReviewer.sessionOrigins as Record<string, { role?: string }>)[started]?.role, undefined)
    const reviewStarted = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'executor.coding_session.started', resourceId: reviewer },
    })
    assert.equal((reviewStarted.metadata as { role?: string }).role, 'reviewer')
    // A third session, of either role, is refused before the machine is asked.
    const asked = calls.length
    assert.match((await call('coding_session_start', { role: 'reviewer', root: 'nessie', task: 'Again' })).output,
      new RegExp(`^This ticket already has a review session \\(${reviewer}\\); use coding_session_send with role "reviewer"\\.`))
    assert.match((await call('coding_session_start', { agent: 'codex', root: 'nessie', task: 'Again' })).output,
      /^This ticket already has a coding session; use coding_session_send\./)
    assert.equal(calls.length, asked)
    // Without a sessionId, each call names its session by role: the implementer unless it says reviewer.
    await call('coding_session_wait', { role: 'reviewer' })
    assert.equal(calls.at(-1)?.args.sessionId, reviewer)
    await call('coding_session_send', { message: 'The reviewer found an unchecked redirect target.' })
    assert.equal(calls.at(-1)?.args.sessionId, started)
    const listedBoth = await call('coding_session_list', {})
    assert.match(listedBoth.output, new RegExp(`${started} \\(implementer, [a-z_]+\\); ${reviewer} \\(reviewer, starting\\)`))

    // A start whose answer was lost is found in the next report by its title, under the ticket's owner key.
    const lost = randomUUID()
    await prisma.executor.update({
      where: { id: minis },
      data: {
        localMcp: bridgeReport([
          { ownerKey: scope.ownerKey, sessionId: started, status: 'closed', title: scope.title },
          { ownerKey: scope.ownerKey, sessionId: lost, status: 'waiting_for_input', title: scope.title },
          // Someone else's session with the same title under another owner is never taken.
          { ownerKey: `sha256:${'c'.repeat(64)}`, sessionId: foreign, title: scope.title },
        ]),
      },
    })
    await call('coding_session_wait', {})
    assert.equal(calls.at(-1)?.args.sessionId, lost, 'the one open implementing session is the default')
    assert.deepEqual((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).sessionIds,
      [started, reviewer, lost])
  } finally {
    try {
      await clearBindings(prisma, world)
      await world.cleanup()
    } finally {
      await prisma.$disconnect()
    }
  }
})

runDatabaseTest('an isolated ticket starts with reviewed choices on a signed-out host', async () => {
  const prisma = new PrismaClient()
  const world = await seedStandingPolicyWorld(prisma)
  try {
    await seatAuthor(prisma, world)
    const machineId = await world.machine({ codingSessions: MACHINE_FACTS, label: 'Client' })
    const policyId = await confirmPolicy(world, [machineId])
    const taskId = await world.task('Fix redirect')
    const work = await world.work({ executorId: machineId, policyId, status: 'active', taskId })
    const wake = await wakeRun(prisma, world, work)
    assert.equal((await bindWake(prisma, wake, work.id)).kind, 'bound')
    const facts = MACHINE_FACTS as unknown as ExecutorCodingSessionsFacts
    const report = bridgeReport([])
    report[0]!.codingModelCatalog = { checkedAt: new Date().toISOString(), configDigest: facts.configDigest,
      providers: { codex: { status: 'unavailable', reason: 'signed_out' } } }
    await prisma.executor.update({ where: { id: machineId }, data: { localMcp: report } })
    const load = async () => (await loadTicketWorkCodingScopes(prisma, { runId: wake.runId, workId: work.id }))[0]!
    assert.equal((await load()).modelCatalog?.providers.codex?.status, 'unavailable')
    await prisma.devTicketIsolation.create({ data: { machineId, projectId: world.projectId,
      organizationId: world.organizationId, teamId: world.teamId, root: 'nessie', configDigest: facts.configDigest,
      host: 'github.com', repositoryId: randomUUID(), repository: 'fixture/client', environmentId: randomUUID(),
      revision: randomUUID(), login: 'fixture', kind: 'github' } })
    const scope = await load()
    assert.equal(scope.modelCatalog, undefined)
    assert.equal(scope.isolated, true)
    let starts = 0
    const base = createExecutorCodingSessions({ facts, ticket: true, liveModelCatalog: !!scope.modelCatalog,
      descriptors: ticketWorkCodingDescriptors(facts, scope), endRecord: async () => undefined,
      personWrote: async () => false, stopRequested: async () => false,
      call: async (_, envelope) => {
        assert.equal(envelope.tool, 'session_start')
        starts++
        return bridgeAnswer({ sessionId: randomUUID(), status: 'starting', title: scope.title })
      } })
    const result = await ticketWorkCodingSessions(prisma, base, scope).execute('coding_session_start',
      { root: 'nessie', agent: 'codex', role: 'implementer', task: 'Fix the redirect', effort: 'low' }, 'start')
    assert.ok(result.success, result.output)
    assert.equal(starts, 1)
  } finally {
    await clearBindings(prisma, world)
    await world.cleanup()
    await prisma.$disconnect()
  }
})
