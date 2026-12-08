import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { EMAIL_SEND_TOOL_ID } from '@nessie/runtime'
import { parseAgentId, parseChannelId, parseOrganizationId, parseTeamId,
  type AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { authorizeCrmWriteDisclosure, consumeCrmWriteDisclosure,
  type CrmWriteDisclosureCall } from './crm-write-disclosure.js'
import { blocksPrivateConversationWrite, requesterOwnsPrivateSources } from './private-conversation-write-gate.js'

/**
 * A person alone with a shared agent may use what they could use themself
 * (docs/standards/disclosure-boundaries/private-conversation-lineage.md →
 * "Own words"): a basis-free write into a wider audience opens only while the live requester wrote every
 * private source, on their own open turn, and then only through the
 * exact-request permit. Every near miss stays refused.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const PERSON = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const MESSAGE = '66666666-6666-4666-8666-666666666666'
const DM = '77777777-7777-4777-8777-777777777777'
const THREAD = '88888888-8888-4888-8888-888888888888'
const SOMEONE_ELSE = '99999999-9999-4999-8999-999999999999'

const sink = (authors: Array<string | null>, asker: string | null = PERSON, messageId = MESSAGE) => {
  const sources = createConsumedSourceSink()
  sources.add({ scopeType: 'channel', scopeId: DM })
  for (const author of authors) {
    sources.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: DM })
  }
  if (asker) sources.openRequestedReads({ userId: asker, messageId, scopeKeys: new Set([`user:${asker}`]) })
  return sources
}
const gate = (toolName: string, input: { authors?: Array<string | null>; asker?: string | null;
  requester?: string | null; agentKind?: 'shared' | 'personal_assistant'; args?: Record<string, unknown>
  isExternal?: boolean; managedResearch?: boolean
  readsEverySource?: boolean } = {}) => blocksPrivateConversationWrite({
  context: { agent: { agentKind: input.agentKind ?? 'shared' },
    consumedSources: sink(input.authors ?? [PERSON], input.asker === undefined ? PERSON : input.asker) } as never,
  isExternal: input.isExternal ?? false, toolName, ...(input.args ? { args: input.args } : {}),
  requesterUserId: input.requester === undefined ? PERSON : input.requester,
  ...(input.managedResearch ? { managedResearch: true } : {}),
  ...(input.readsEverySource ? { requesterReadsEverySource: true } : {}),
})

const OWN_WORDS = ['ticket_create', 'ticket_update', 'kb_comment_add', 'kb_comment_reply', 'kb_note_add']

test('the requester\'s own words open the own-words writes; every near miss keeps them closed', () => {
  for (const tool of OWN_WORDS) {
    assert.equal(gate(tool), false, `${tool}: the person alone wrote everything private`)
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE] }), true, `${tool}: a second author`)
    assert.equal(gate(tool, { authors: [PERSON, null] }), true, `${tool}: an unknown author`)
    assert.equal(gate(tool, { asker: null }), true, `${tool}: an unattended run opens no turn`)
    assert.equal(gate(tool, { asker: SOMEONE_ELSE }), true, `${tool}: somebody else's turn (a replay they pressed)`)
    assert.equal(gate(tool, { requester: null }), true, `${tool}: an agent actor names nobody asking`)
    assert.equal(gate(tool, { authors: [SOMEONE_ELSE], requester: SOMEONE_ELSE, asker: SOMEONE_ELSE }), false,
      `${tool}: the other person's own DM is theirs, not this person's`)
    assert.equal(gate(tool, { authors: [SOMEONE_ELSE] }), true, `${tool}: another person's private words`)
  }
  for (const action of ['create', 'reschedule', 'complete', 'cancel']) {
    assert.equal(gate('clients_tasks', { args: { action } }), false, action)
    assert.equal(gate('clients_tasks', { args: { action }, authors: [PERSON, SOMEONE_ELSE] }), true, action)
  }
})

test('the Outbox is left to its handler\'s requester authority, whoever wrote the private sources', () => {
  for (const tool of ['clients_message_prepare', 'clients_message_revise']) {
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE] }), false, tool)
    assert.equal(gate(tool, { authors: [null], asker: null, requester: null }), false, tool)
  }
})

test('an outsider send opens to a requester who reads every source, then meets its own approval', () => {
  for (const tool of [EMAIL_SEND_TOOL_ID, 'mailbox_send', 'clients_reply', 'social_comment_reply']) {
    assert.equal(gate(tool, { readsEverySource: true }), false, `${tool}: the live requester reads it all`)
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE], readsEverySource: true }), false,
      `${tool}: whoever wrote the private sources`)
    assert.equal(gate(tool), true, `${tool}: their own words, with no confirmed reach`)
    assert.equal(gate(tool, { asker: null, requester: null }), true, `${tool}: nobody is asking`)
  }
})

test('a workflow stays closed to a private source whoever asks: the organisation reads it across teams', () => {
  for (const tool of ['workflow_create', 'workflow_update']) {
    assert.equal(gate(tool), true, tool)
    assert.equal(gate(tool, { readsEverySource: true }), true, tool)
  }
  // Its handler declines a private run itself: a review link, no approval record, nothing copied.
  assert.equal(gate('kb_publish_request', { authors: [PERSON, SOMEONE_ELSE] }), false)
  assert.equal(gate('ticket_create', { agentKind: 'personal_assistant', authors: [SOMEONE_ELSE] }), false,
    'the Personal Assistant keeps its own rule')
})

test('DeepWater is the live requester\'s own while they wrote every private source', () => {
  const research = { isExternal: true, managedResearch: true }
  assert.equal(gate('mcp_research_scope_start', research), false)
  assert.equal(gate('mcp_research_scope_start', { ...research, authors: [PERSON, SOMEONE_ELSE] }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, authors: [null] }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, asker: null }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, requester: null }), true)
  assert.equal(gate('mcp_publish', { isExternal: true }), true, 'any other shared credential stays closed')
})

test('the predicate needs a source, a live turn and one known author', () => {
  const context = (sources: ReturnType<typeof sink>) => ({ consumedSources: sources })
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON])), PERSON), true)
  assert.equal(requesterOwnsPrivateSources(context(sink([])), PERSON), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON], null)), PERSON), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON])), null), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON, null])), PERSON), false)
})

const permitFixture = (authors: Array<string | null> = [PERSON]) => {
  const sources = sink(authors)
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: PERSON, roles: ['member'] },
    tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
    actionContext: { requestId: 'request', agentId: parseAgentId(AGENT), toolId: 'ticket_create',
      channelId: parseChannelId(DM) } }
  const call: CrmWriteDisclosureCall = { actorContext: actor, agentId: AGENT, runId: RUN, threadId: THREAD,
    messageId: MESSAGE, channelId: DM, organizationId: ORG, teamId: TEAM, toolCallId: 'call-1',
    toolName: 'ticket_create', sources, args: { title: 'Zavolat panu Novákovi kvůli ochutnávce', projectId: 'p-1' } }
  const state = { agentKind: 'shared', triggerMessageId: MESSAGE, author: PERSON, verdict: '{"write":true}',
    prompts: [] as string[] }
  const prisma = {
    agent: { findUnique: async () => ({ agentKind: state.agentKind }) },
    message: { findFirst: async ({ where }: { where: { id: string } }) => where.id === MESSAGE
      ? { role: 'user', userId: state.author, agentId: null, onBehalfOfUserId: null, metadata: {},
        content: 'Prosím, založ mi tiket: zavolat panu Novákovi kvůli ochutnávce.', deletedAt: null }
      : null },
    run: { findFirst: async () => ({ id: RUN, agentId: AGENT, threadId: THREAD,
      triggerMessageId: state.triggerMessageId }) },
  } as unknown as PrismaClient
  const mint = (changes: Partial<Parameters<typeof authorizeCrmWriteDisclosure>[0]> = {}) =>
    authorizeCrmWriteDisclosure({ ...call, prisma, liveRequester: true, parentAgentId: null,
      assertSourcesCurrent: async () => undefined, now: () => 1_000,
      runUtility: async (prompt) => { state.prompts.push(prompt); return state.verdict }, ...changes })
  return { call, state, mint }
}

test('an exact request from the sole author mints one permit bound to this exact call', async () => {
  const f = permitFixture()
  const admission = await f.mint()
  assert.equal(admission.status, 'authorized')
  assert.match(f.state.prompts[0]!, /založ mi tiket/u)
  assert.match(f.state.prompts[0]!, /ticket_create/u)
  if (admission.status !== 'authorized') return
  assert.equal(await consumeCrmWriteDisclosure(admission.permit, { ...f.call, args: { title: 'Something else' } }),
    false, 'other values are not what was asked for')
  const again = await f.mint()
  assert.ok(again.status === 'authorized')
  if (again.status !== 'authorized') return
  assert.equal(await consumeCrmWriteDisclosure(again.permit, f.call), true)
  assert.equal(await consumeCrmWriteDisclosure(again.permit, f.call), false, 'once')
})

test('every near miss is denied the permit', async () => {
  const cases: Array<[string, () => Promise<{ status: string }>]> = [
    ['a second author', () => permitFixture([PERSON, SOMEONE_ELSE]).mint()],
    ['an unknown author', () => permitFixture([PERSON, null]).mint()],
    ['an unattended run', () => permitFixture().mint({ liveRequester: false })],
    ['a delegated child', () => permitFixture().mint({ parentAgentId: AGENT })],
    ['no judgement', () => permitFixture().mint({ runUtility: undefined })],
    ['a judgement against it', async () => {
      const f = permitFixture()
      f.state.verdict = '{"write":false}'
      return f.mint()
    }],
    ['a replayed turn whose run answers another message', async () => {
      const f = permitFixture()
      f.state.triggerMessageId = SOMEONE_ELSE
      return f.mint()
    }],
    ['a request written by somebody else', async () => {
      const f = permitFixture()
      f.state.author = SOMEONE_ELSE
      return f.mint()
    }],
    ['a turn opened for another message', () => permitFixture().mint({ messageId: SOMEONE_ELSE })],
  ]
  for (const [name, mint] of cases) assert.equal((await mint()).status, 'denied', name)
})

test('the Personal Assistant and a run with nothing private need no permit', async () => {
  const pa = permitFixture([SOMEONE_ELSE])
  pa.state.agentKind = 'personal_assistant'
  assert.equal((await pa.mint()).status, 'unneeded')
  const publicRun = permitFixture([])
  assert.equal((await publicRun.mint()).status, 'unneeded')
  assert.equal(publicRun.state.prompts.length, 0)
})
