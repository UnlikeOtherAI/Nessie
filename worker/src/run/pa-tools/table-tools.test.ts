import assert from 'node:assert/strict'
import test from 'node:test'

import { INTERNAL_EVENTS, TABLE_TOOL_IDS, TABLE_WRITE_TOOL_IDS, parseOrganizationId, parseTeamId } from '@nessie/schemas'
import type { TableAudience } from '@nessie/team-data/tools'

import { clientsReplyRunHolds, websiteChatRunHolds } from '../execute/clients-reply-setup.js'
import { authorizeCrmWriteDisclosure } from '../execute/crm-write-disclosure.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from '../execute/disclosure-basis.js'
import { conversationTurnLineage } from '../execute/private-conversation-lineage.js'
import { withheldForInternalEvent } from '../execute/internal-event-run-setup.js'
import { resolveWithheldRunToolIds } from '../execute/run-tool-admission.js'
import { blocksPrivateConversationWrite, ownWordsExportTool } from '../execute/private-conversation-write-gate.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertTableWriteShareable, stampTableReads } from './table-disclosure.js'
import { tableViewerForRun } from './table-viewer.js'

/*
 * What a table tool's run may read and where it may write
 * (docs/plans/2026-11-17-team-databases/access-and-agents.md → "Disclosure"):
 * the four checks the plan names, the stamps, the run's viewer, and the wakes
 * that hold none of the tools.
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
const BIDS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OPEN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

type Context = BuiltinToolRuntimeContext & { consumedSources: ConsumedSourceSink }
type ProjectQuery = { where: { id: { in: string[] } } }

/** A run in the team's DM with a shared agent; the store knows one protected and one public project. */
const runContext = (input: { live?: boolean; toolId?: string; sources?: (sink: ConsumedSourceSink) => void
  roomProjectId?: string | null
  /** Ids of the team's public channels and of the agents every member can read, as the store answers. */
  publicChannels?: string[]; teamReadableAgents?: string[] } = {}): Context => {
  const sources = createConsumedSourceSink()
  input.sources?.(sources)
  const live = input.live ?? false
  const projects = [{ id: BIDS, visibility: 'protected' }, { id: OPEN, visibility: 'public' }]
  return { agentId: AGENT, agentKind: 'shared', toolCallId: 'call-1', consumedSources: sources,
    prisma: {
      project: {
        findMany: async (query: ProjectQuery) => projects.filter((row) => query.where.id.in.includes(row.id)),
      },
      channel: { findMany: async (query: ProjectQuery) => (input.publicChannels ?? [])
        .filter((id) => query.where.id.in.includes(id)).map((id) => ({ id })) },
      agent: { findMany: async (query: { where: { AND: [unknown, { id: { in: string[] } }] } }) =>
        (input.teamReadableAgents ?? []).filter((id) => query.where.AND[1].id.in.includes(id)).map((id) => ({ id })) },
    },
    actorContext: {
      actor: live ? { actorType: 'user', actorId: ALICE } : { actorType: 'agent', actorId: AGENT },
      tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
      actionContext: { requestId: 'request', agentId: AGENT, toolId: input.toolId ?? 'table_rows_write',
        channelId: DM, purpose: '' },
    },
    channel: { id: DM, organizationId: parseOrganizationId(ORG), owningTeamId: TEAM,
      projectId: input.roomProjectId ?? null },
    run: { id: RUN, interactive: live, threadId: THREAD, messageId: MESSAGE },
  } as unknown as Context
}

/** The run context the private-conversation gate reads: its sources and its agent's kind. */
const asRun = (context: Context) => ({ ...context, agent: { agentKind: 'shared' } }) as never

const TEAM_TABLE: TableAudience = { scopeType: 'team', scopeId: TEAM }
const BIDS_TABLE: TableAudience = { scopeType: 'project', scopeId: BIDS }
const ROW = { table: 'venues', mode: 'insert', rows: [{ values: { name: 'Hospoda U Kocoura' } }] }
const write = (context: Context, audience = TEAM_TABLE) =>
  assertTableWriteShareable(context, { toolName: 'table_rows_write', args: ROW }, audience)

test('a run that read only the team’s or public material writes the team’s table', async () => {
  await write(runContext({ sources: (sink) => {
    sink.add({ scopeType: 'team', scopeId: TEAM })
    sink.add({ scopeType: 'project', scopeId: OPEN })
  } }))
})

test('a protected project’s document refuses the team’s table and is allowed into that project’s table', async () => {
  const read = (sink: ConsumedSourceSink) => sink.add({ scopeType: 'project', scopeId: BIDS })
  await assert.rejects(write(runContext({ sources: read })), (error: Error) => {
    assert.match(error.message, /not open to the whole team/u)
    assert.match(error.message, /Everyone in the channel’s team reads this table, so nothing was written\./u)
    assert.match(error.message, /A person who may read that source can add it to the table themselves\./u)
    return true
  })
  await write(runContext({ sources: read }), BIDS_TABLE)
  // The project's table implies its own project only: another person's material still refuses it.
  await assert.rejects(write(runContext({ sources: (sink) => {
    read(sink)
    sink.add({ scopeType: 'user', scopeId: BOB })
  } }), BIDS_TABLE), /only one person may read.*Everyone who reads this table’s project reads this table/su)
})

test('a call whose filter looks into a protected project’s table cannot write the team’s table', async () => {
  await assert.rejects(assertTableWriteShareable(runContext(), { toolName: 'table_rows_write', args: ROW },
    TEAM_TABLE, { scopes: [BIDS_TABLE] }), /not open to the whole team/u)
})

const dictation = (authors: string[]) => {
  const context = runContext({ live: true, sources: (sink) => {
    for (const author of authors) sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: DM })
    sink.openRequestedReads({ userId: ALICE, messageId: MESSAGE, scopeKeys: new Set() })
  } })
  const prisma = {
    agent: { findUnique: async () => ({ agentKind: 'shared' }) },
    message: { findFirst: async () => ({ role: 'user', userId: ALICE, agentId: null, onBehalfOfUserId: null,
      metadata: null, content: 'Přidej do tabulky hospodu U Kocoura, prosím.', deletedAt: null }) },
    run: { findFirst: async () => ({ id: RUN, agentId: AGENT, threadId: THREAD, triggerMessageId: MESSAGE }) },
  }
  const mint = () => authorizeCrmWriteDisclosure({ prisma: prisma as never, actorContext: context.actorContext,
    agentId: AGENT, runId: RUN, threadId: THREAD, messageId: MESSAGE, channelId: DM, organizationId: ORG,
    teamId: TEAM, toolCallId: 'call-1', toolName: 'table_rows_write', args: ROW, sources: context.consumedSources,
    liveRequester: true, parentAgentId: null, assertSourcesCurrent: async () => undefined,
    runUtility: async () => '{"write":true}' })
  return { context, mint }
}

test('a person alone with a shared agent who dictates a row writes it, on their exact request once', async () => {
  for (const tool of TABLE_WRITE_TOOL_IDS) assert.equal(ownWordsExportTool(tool), true, `${tool} is an own-words write`)
  const own = dictation([ALICE])
  assert.equal(blocksPrivateConversationWrite({ context: asRun(own.context), isExternal: false,
    requesterUserId: ALICE, toolName: 'table_rows_write', args: ROW }), false, 'the gate lets their own words through')
  await assert.rejects(write(own.context), /A person in that conversation can add the rows themselves\./u,
    'without the permit their own words stay out')
  const admission = await own.mint()
  assert.equal(admission.status, 'authorized')
  if (admission.status !== 'authorized') return
  const permitted = { ...own.context, crmWriteDisclosurePermit: admission.permit } as Context
  await write(permitted)
  await assert.rejects(write(permitted), /can add the rows themselves/u, 'the permit is spent')

  const shared = dictation([ALICE, BOB])
  assert.equal((await shared.mint()).status, 'denied', 'another author’s words get no permit')
})

test('an unattended run carrying a private conversation is refused', async () => {
  const unattended = runContext({ sources: (sink) =>
    sink.addPrivateConversationSource({ sourceAuthorUserId: ALICE, sourceChannelId: DM }) })
  assert.equal(blocksPrivateConversationWrite({ context: asRun(unattended), isExternal: false,
    requesterUserId: null, toolName: 'table_create', args: {} }), true)
  await assert.rejects(write(unattended), /can add the rows themselves/u)
  await assert.rejects(write({ ...unattended, consumedSources: undefined } as unknown as Context),
    /keeps no record of what it read/u)
})

test('a read stamps the team for the team’s table and the project for a project’s', () => {
  const context = runContext()
  stampTableReads(context, [TEAM_TABLE, BIDS_TABLE])
  assert.deepEqual(context.consumedSources.list(), [TEAM_TABLE, BIDS_TABLE])
})

test('an unattended run reads the team’s tables, and a project’s only when its room is in that project', async () => {
  const viewer = await tableViewerForRun(runContext({ roomProjectId: BIDS }))
  assert.deepEqual(viewer.actor, { kind: 'agent', agentId: AGENT, runId: RUN })
  assert.equal(await viewer.readsProject(BIDS), true)
  assert.equal(await viewer.readsProject(OPEN), false, 'not even a public project the room is not in')
  assert.equal(await viewer.mayWidenProject(BIDS), false)
  const teamRoom = await tableViewerForRun(runContext())
  assert.equal(await teamRoom.readsProject(BIDS), false)
})

test('a live person’s run reads what that person may, and the agent stays the actor', async () => {
  const context = runContext({ live: true })
  Object.assign(context.prisma, {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ role: 'member', deactivatedAt: null }) },
    project: { findFirst: async (query: { where: { id: string } }) =>
      query.where.id === BIDS ? { visibility: 'protected' } : null },
    projectMember: { count: async (query: { where: { projectId: string } }) => query.where.projectId === BIDS ? 1 : 0 },
  })
  const viewer = await tableViewerForRun(context)
  assert.deepEqual(viewer.actor, { kind: 'agent', agentId: AGENT, runId: RUN })
  assert.equal(await viewer.readsProject(BIDS), true, 'Alice is in Bids')
  assert.equal(await viewer.readsProject(OPEN), false, 'a project not in the team is not hers to read here')
  assert.equal(await viewer.mayWidenProject(BIDS), false, 'widening stays a person’s, in Table settings')
})

test('a customer’s, a website visitor’s and an untrusted event’s wake hold none of the tools', () => {
  const untrusted = INTERNAL_EVENTS.filter((entry) => entry.trust === 'untrusted')
  assert.ok(untrusted.length > 0)
  for (const tool of TABLE_TOOL_IDS) {
    assert.equal(clientsReplyRunHolds(tool), false, `a customer's wake holds ${tool}`)
    assert.equal(websiteChatRunHolds(tool), false, `a visitor's wake holds ${tool}`)
    for (const entry of untrusted) assert.ok(withheldForInternalEvent(entry).has(tool), `${entry.name} holds ${tool}`)
  }
})

const PUBLIC_ROOM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const PRIVATE_ROOM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

/** What a run's window records for one person's turn in its room, as `admitConversationTurns` adds it. */
const roomWindow = (room: { id: string; visibility: 'public' | 'private' }) => (sink: ConsumedSourceSink) => {
  const lineage = conversationTurnLineage({ role: 'user', userId: ALICE, agentId: null, onBehalfOfUserId: null,
    metadata: null, content: 'Zapiš, že U Kocoura má 40 míst.', basisScopes: [], disclosureSources: [] } as never,
  room)
  sink.addAll(lineage.basisScopes)
  for (const source of lineage.disclosureSources) sink.addPrivateConversationSource(source)
  // What every run in a room carries before it reads anything: its room and its own agent.
  sink.add({ scopeType: 'channel', scopeId: room.id })
  sink.add({ scopeType: 'agent', scopeId: AGENT })
}

test('a run in a public room of a protected project writes that project’s table', async () => {
  await write(runContext({ roomProjectId: BIDS, sources: roomWindow({ id: PUBLIC_ROOM, visibility: 'public' }),
    publicChannels: [PUBLIC_ROOM], teamReadableAgents: [AGENT] }), BIDS_TABLE)
})

test('a run in a private room of a protected project is refused with the plain reason', async () => {
  await assert.rejects(write(runContext({ roomProjectId: BIDS,
    sources: roomWindow({ id: PRIVATE_ROOM, visibility: 'private' }), publicChannels: [PUBLIC_ROOM],
    teamReadableAgents: [AGENT] }), BIDS_TABLE), (error: Error) => {
    assert.match(error.message, /This run read a conversation not every member of the team may read\./u)
    assert.match(error.message, /Everyone who reads this table’s project reads this table, so nothing was written\./u)
    assert.match(error.message, /A person in that conversation can add the rows themselves\./u)
    return true
  })
})

test('with Tables off, a run is offered none of the table tools', () => {
  const withheld = (tablesEnabled?: boolean) => resolveWithheldRunToolIds({ isHandoffTurn: false, todosEnabled: true,
    clientsChannels: false, ...(tablesEnabled === undefined ? {} : { tablesEnabled }) })
  for (const tool of TABLE_TOOL_IDS) {
    assert.equal(withheld(true).has(tool), false, `${tool} is offered when Tables are on`)
    assert.equal(withheld(false).has(tool), true, `${tool} is withheld when Tables are off`)
    assert.equal(withheld().has(tool), true, `${tool} is withheld from a run that does not say Tables are on`)
  }
})
