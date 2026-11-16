import assert from 'node:assert/strict'
import test from 'node:test'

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
 * own; a private conversation's own words reach a team surface only on their
 * sole author's exact request.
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

const context = (input: { live?: boolean; toolId?: string; sources?: (sink: ConsumedSourceSink) => void } = {}) => {
  const calls: CommsContactAgentRequest[] = []
  const sources = createConsumedSourceSink()
  input.sources?.(sources)
  const live = input.live ?? false
  return { calls, context: { agentId: AGENT, agentKind: 'shared', toolCallId: 'call-1', consumedSources: sources,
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

test('the Outbox and a batch refuse a person’s, a project’s or a restricted room’s material', async () => {
  const kinds: Array<[(sink: ConsumedSourceSink) => void, RegExp]> = [
    [aliceRecords, /only one person may read/u],
    [(sink) => sink.add({ scopeType: 'project', scopeId: 'project-1' }), /a project’s material/u],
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
