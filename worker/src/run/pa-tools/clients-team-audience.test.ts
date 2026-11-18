import assert from 'node:assert/strict'
import test from 'node:test'

import { buildTeamReadableAgentWhere, channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import { parseOrganizationId, parseTeamId, type CommsContactAgentRequest } from '@nessie/schemas'

import { authorizeCrmWriteDisclosure } from '../execute/crm-write-disclosure.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runClientsBatchProposeTool } from './clients-batch-tool.js'
import { runClientsIdentityTool, runClientsTasksReadTool } from './clients-identity-tool.js'
import { assertOutboxSourcesShareable, runClientsMessageReviseTool } from './clients-outbox-tool.js'

/*
 * What a run read decides where its words may go
 * (docs/standards/disclosure-boundaries.md). Next steps are one person's to
 * read; the Outbox and a batch are the whole team's, with no basis of their
 * own, so they take the team's material and what every member of the team
 * may read: a public project, a public channel, a team-readable agent; a
 * private conversation's own words reach a team surface only on their sole
 * author's exact request.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const ALICE = '33333333-3333-4333-8333-333333333333'
const BOB = '77777777-7777-4777-8777-777777777777'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const DM = '66666666-6666-4666-8666-666666666666'
const THREAD = '88888888-8888-4888-8888-888888888888'
const MESSAGE = '99999999-9999-4999-8999-999999999999'

type Context = BuiltinToolRuntimeContext & { consumedSources: ConsumedSourceSink }
type ProjectRow = { id: string; visibility: 'public' | 'protected' }
type ProjectQuery = { where: { id: { in: string[] }; organizationId: string; deletedAt: null; AND: unknown[] } }

const context = (input: { live?: boolean; toolId?: string; sources?: (sink: ConsumedSourceSink) => void
  /** The team's live projects, as the store would answer for the ids asked. */
  projects?: ProjectRow[]
  /** Ids of the team's public channels and of the agents every member can read. */
  publicChannels?: string[]; teamReadableAgents?: string[] } = {}) => {
  const calls: CommsContactAgentRequest[] = []
  const projectQueries: ProjectQuery[] = []
  const channelQueries: Array<{ where: Record<string, unknown> & { id: { in: string[] } } }> = []
  const agentQueries: Array<{ where: { AND: [unknown, { id: { in: string[] } }] } }> = []
  const sources = createConsumedSourceSink()
  input.sources?.(sources)
  const live = input.live ?? false
  return { calls, projectQueries, channelQueries, agentQueries, context: { agentId: AGENT, agentKind: 'shared',
    toolCallId: 'call-1', consumedSources: sources,
    prisma: {
      project: { findMany: async (query: ProjectQuery) => {
        projectQueries.push(query)
        return (input.projects ?? []).filter((project) => query.where.id.in.includes(project.id))
      } },
      channel: { findMany: async (query: (typeof channelQueries)[number]) => {
        channelQueries.push(query)
        return (input.publicChannels ?? []).filter((id) => query.where.id.in.includes(id)).map((id) => ({ id }))
      } },
      agent: { findMany: async (query: (typeof agentQueries)[number]) => {
        agentQueries.push(query)
        return (input.teamReadableAgents ?? []).filter((id) => query.where.AND[1].id.in.includes(id))
          .map((id) => ({ id }))
      } },
    },
    actorContext: {
      actor: live ? { actorType: 'user', actorId: ALICE } : { actorType: 'agent', actorId: AGENT },
      tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
      actionContext: { requestId: 'request', agentId: AGENT, toolId: input.toolId ?? 'clients_tasks_read',
        channelId: DM, purpose: '', ...(live ? {} : { effectiveUserId: ALICE }) },
    },
    channel: { id: DM, organizationId: parseOrganizationId(ORG), owningTeamId: TEAM, projectId: null },
    run: { id: RUN, interactive: live, threadId: THREAD, messageId: MESSAGE },
    clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
      calls.push(request)
      return { tasks: [], task: { id: 'task-1' } }
    } } as unknown as Context }
}

const aliceRecords = (sink: ConsumedSourceSink) => sink.add({ scopeType: 'user', scopeId: ALICE })

test('a next-step read restricts what it returns to the person it was read as', async () => {
  const { context: scheduled } = context()
  await runClientsTasksReadTool(scheduled, { action: 'list' })
  assert.ok(scheduled.consumedSources.list().some((scope) => scope.scopeType === 'user' && scope.scopeId === ALICE),
    'the result stamps user:<person>, so a reply built from it stays hers')
})

test('the Outbox and a batch refuse a person’s, a closed project’s or a restricted room’s material', async () => {
  const kinds: Array<[(sink: ConsumedSourceSink) => void, RegExp]> = [
    [aliceRecords, /only one person may read/u],
    [(sink) => sink.add({ scopeType: 'project', scopeId: 'project-1' }), /not open to the whole team/u],
    [(sink) => sink.add({ scopeType: 'channel', scopeId: 'payroll-room' }), /not every member of the team/u],
  ]
  for (const [sources, words] of kinds) {
    const { context: run } = context({ sources })
    // A permit for private words does not reach this: no person decided the team may read it.
    const permitted = { ...run, crmWriteDisclosurePermit: Object.freeze({}) } as never
    await assert.rejects(assertOutboxSourcesShareable(permitted, 'clients_message_prepare', {}), words)
    await assert.rejects(runClientsMessageReviseTool(run, { messages: [{ itemId: RUN, body: 'Hi' }] }),
      /reads the Outbox/u)
    await assert.rejects(runClientsBatchProposeTool(run, { name: 'Pubs', purpose: 'marketing', body: 'Hi',
      audience: { listId: RUN } }), /reads an outreach batch/u)
  }
  const { context: teamOnly } = context({ sources: (sink) => sink.add({ scopeType: 'team', scopeId: TEAM }) })
  await assertOutboxSourcesShareable(teamOnly, 'clients_message_prepare', {})
  const { context: privateWords } = context({ sources: (sink) => sink.addPrivateConversationSource(
    { sourceAuthorUserId: ALICE, sourceChannelId: DM }) })
  await assert.rejects(runClientsBatchProposeTool(privateWords, { name: 'Pubs', purpose: 'marketing', body: 'Hi',
    audience: { listId: RUN } }), /read private messages/u)
})

test('a public project of the team is the team’s to read; a protected or unknown one is not', async () => {
  const sales = (sink: ConsumedSourceSink) => sink.add({ scopeType: 'project', scopeId: 'project-1' })
  const open = context({ sources: sales, projects: [{ id: 'project-1', visibility: 'public' }] })
  await assertOutboxSourcesShareable(open.context, 'clients_message_prepare', {})
  // The question asked of the store is bounded by the run's organisation and team, and skips deleted projects.
  assert.deepEqual(open.projectQueries.map((query) => query.where), [{ id: { in: ['project-1'] },
    organizationId: ORG, deletedAt: null, AND: [projectInTeamWhere(TEAM)] }])

  const closed = context({ sources: sales, projects: [{ id: 'project-1', visibility: 'protected' }] })
  await assert.rejects(assertOutboxSourcesShareable(closed.context, 'clients_message_prepare', {}),
    /not open to the whole team/u)
  // Another team's project, or a deleted one, is not among the team's live projects at all.
  const elsewhere = context({ sources: sales, projects: [{ id: 'project-2', visibility: 'public' }] })
  await assert.rejects(assertOutboxSourcesShareable(elsewhere.context, 'clients_message_prepare', {}),
    /not open to the whole team/u)
  // A public project beside one person's records still refuses, for the records.
  const mixed = context({ sources: (sink) => { sales(sink); aliceRecords(sink) },
    projects: [{ id: 'project-1', visibility: 'public' }] })
  await assert.rejects(assertOutboxSourcesShareable(mixed.context, 'clients_message_prepare', {}),
    /only one person may read/u)
  // No project was read: the store is not asked.
  const none = context({ sources: (sink) => sink.add({ scopeType: 'team', scopeId: TEAM }) })
  await assertOutboxSourcesShareable(none.context, 'clients_message_prepare', {})
  assert.equal(none.projectQueries.length, 0)
})

test('a run in a public room as a team-readable agent may prepare; a closed room or private agent may not', async () => {
  // What every run in a project's public channel carries before it reads anything: its room and its own agent.
  const ownContext = (sink: ConsumedSourceSink) => {
    sink.add({ scopeType: 'channel', scopeId: 'sales-room' })
    sink.add({ scopeType: 'agent', scopeId: AGENT })
  }
  const open = context({ sources: ownContext, publicChannels: ['sales-room'], teamReadableAgents: [AGENT] })
  await assertOutboxSourcesShareable(open.context, 'clients_message_prepare', {})
  // Both questions are bounded by the run's organisation and team; the agent one is the canonical predicate.
  assert.deepEqual(open.channelQueries.map((query) => query.where), [{ id: { in: ['sales-room'] },
    organizationId: ORG, deletedAt: null, type: 'standard', systemChannelType: null, dashboardId: null,
    visibility: 'public', AND: [channelInTeamWhere(TEAM)] }])
  assert.deepEqual(open.agentQueries.map((query) => query.where), [{ AND: [
    buildTeamReadableAgentWhere({ organizationId: ORG, teamId: TEAM }), { id: { in: [AGENT] } }] }])

  const closedRoom = context({ sources: ownContext, teamReadableAgents: [AGENT] })
  await assert.rejects(assertOutboxSourcesShareable(closedRoom.context, 'clients_message_prepare', {}),
    /not every member of the team may read/u)
  const privateAgent = context({ sources: ownContext, publicChannels: ['sales-room'] })
  await assert.rejects(assertOutboxSourcesShareable(privateAgent.context, 'clients_message_prepare', {}),
    /agent not every member of the team can read/u)
  // Another agent's private material beside the run's own readable agent still refuses.
  const otherAgent = context({
    sources: (sink) => { ownContext(sink); sink.add({ scopeType: 'agent', scopeId: BOB }) },
    publicChannels: ['sales-room'], teamReadableAgents: [AGENT],
  })
  await assert.rejects(assertOutboxSourcesShareable(otherAgent.context, 'clients_message_prepare', {}),
    /agent not every member of the team can read/u)
})

const TASK = { action: 'create', title: 'Call the Crown', dueDate: '2026-11-20T09:00:00Z', assigneeUserId: ALICE,
  clientReference: { provider: 'deepcrm', teamId: TEAM, objectId: 'business', recordId: 'crown' } }

const ownDirectConversation = (authors: string[]) => {
  const built = context({ live: true, toolId: 'clients_tasks', sources: (sink) => {
    for (const author of authors) sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: DM })
    sink.openRequestedReads({ userId: ALICE, messageId: MESSAGE, scopeKeys: new Set() })
  } })
  const prisma = {
    agent: { findUnique: async () => ({ agentKind: 'shared' }) },
    message: { findFirst: async () => ({ role: 'user', userId: ALICE, agentId: null, onBehalfOfUserId: null,
      metadata: null, content: 'Add a next step to call the Crown on Friday.', deletedAt: null }) },
    run: { findFirst: async () => ({ id: RUN, agentId: AGENT, threadId: THREAD, triggerMessageId: MESSAGE }) },
  }
  const mint = () => authorizeCrmWriteDisclosure({ prisma: prisma as never, actorContext: built.context.actorContext,
    agentId: AGENT, runId: RUN, threadId: THREAD, messageId: MESSAGE, channelId: DM, organizationId: ORG,
    teamId: TEAM, toolCallId: 'call-1', toolName: 'clients_tasks', args: TASK, sources: built.context.consumedSources,
    liveRequester: true, parentAgentId: null, assertSourcesCurrent: async () => undefined,
    runUtility: async () => '{"write":true}' })
  return { ...built, mint }
}

test('a next step from the person’s own direct conversation needs, and spends, their exact request', async () => {
  const own = ownDirectConversation([ALICE])
  await assert.rejects(runClientsIdentityTool('clients_tasks', own.context, TASK), /Restricted conversation/u,
    'without the permit their own words stay out')
  const admission = await own.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  const permitted = { ...own.context, crmWriteDisclosurePermit: admission.permit }
  await runClientsIdentityTool('clients_tasks', permitted, TASK)
  assert.equal(own.calls.at(-1)?.action.operation, 'client_task_create')
  await assert.rejects(runClientsIdentityTool('clients_tasks', permitted, TASK), /expired or changed/u,
    'the permit is spent')

  const shared = ownDirectConversation([ALICE, BOB])
  assert.equal((await shared.mint()).status, 'denied', 'another author’s words get no permit')
  await assert.rejects(runClientsIdentityTool('clients_tasks', shared.context, TASK), /Restricted conversation/u)
  assert.equal(shared.calls.length, 0)
})
