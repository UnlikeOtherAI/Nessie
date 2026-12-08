import assert from 'node:assert/strict'
import test from 'node:test'

import { parseOrganizationId, parseTeamId } from '@nessie/schemas'

import { createConsumedSourceSink, type ConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertTableWriteShareable } from './table-disclosure.js'
import { resolveRunImportSource } from './table-import-source.js'

/*
 * What reading an import's file brings into a run, and what that does to a
 * write (docs/plans/2026-11-17-team-databases/access-and-agents.md →
 * "Disclosure"): the file is admitted the way `attachment_read` admits it and
 * stamps what its message carried; a start holds the table to that too.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const ALICE = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const ROOM = '66666666-6666-4666-8666-666666666666'
const FILE = '77777777-7777-4777-8777-777777777777'
const MESSAGE = '88888888-8888-4888-8888-888888888888'
const BIDS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

/** An unattended run in a private room of the Bids project, where a person posted a CSV. */
const unattended = (sink: ConsumedSourceSink): BuiltinToolRuntimeContext => ({
  agentId: AGENT, agentKind: 'shared', toolCallId: 'call-1', consumedSources: sink,
  prisma: {
    attachment: { findFirst: async () => ({ id: FILE, organizationId: ORG, filename: 'nabídky.csv', mime: 'text/csv',
      messageId: MESSAGE, knowledgePageId: null, emailMessageId: null, commsMessageId: null, taskId: null,
      executorCommandId: null, uploaderId: ALICE }) },
    message: { findFirst: async () => ({ agentId: null, metadata: null, onBehalfOfUserId: null, role: 'user',
      userId: ALICE, basisScopes: [{ scopeType: 'project', scopeId: BIDS }], disclosureSources: [],
      thread: { channel: { id: ROOM, visibility: 'private', type: 'standard', systemChannelType: null } } }) },
    channel: { findMany: async () => [] },
    project: { findMany: async () => [{ id: BIDS, visibility: 'protected' }] },
    agent: { findMany: async () => [] },
  },
  actorContext: { actor: { actorType: 'agent', actorId: AGENT },
    tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
    actionContext: { requestId: 'request', agentId: AGENT, toolId: 'table_import', channelId: ROOM, purpose: '' } },
  channel: { id: ROOM, organizationId: parseOrganizationId(ORG), owningTeamId: TEAM, projectId: BIDS },
  run: { id: 'run', interactive: false, threadId: 'thread', messageId: MESSAGE },
}) as unknown as BuiltinToolRuntimeContext

test('reading an import\'s file stamps what its message carried, as attachment_read does', async () => {
  const sink = createConsumedSourceSink()
  const source = await resolveRunImportSource(unattended(sink), { attachmentId: FILE })
  assert.deepEqual(source.reference, { kind: 'attachment', id: FILE, name: 'nabídky.csv', format: 'csv',
    attachmentId: FILE, versionId: null })
  assert.ok(sink.list().some((scope) => scope.scopeType === 'project' && scope.scopeId === BIDS), 'its basis')
  assert.deepEqual(sink.privateConversationSources(), [{ sourceAuthorUserId: ALICE, sourceChannelId: ROOM }],
    'and the private room it was posted in, by its author')
})

test('a start is held to its file: a private room the run had not read refuses the table', async () => {
  const probe = createConsumedSourceSink()
  await resolveRunImportSource(unattended(probe), { attachmentId: FILE })
  const run = unattended(createConsumedSourceSink())
  // The project's own table takes the project's material, but not the words of a room the run never read.
  await assert.rejects(assertTableWriteShareable(run, 'table_import', { scopeType: 'project', scopeId: BIDS },
    probe.list()),
  /a conversation not every member of the team may read.*A person who may read that source can add it to the table/su)
  // The team's table takes neither.
  await assert.rejects(assertTableWriteShareable(run, 'table_import', { scopeType: 'team', scopeId: TEAM },
    probe.list()), /not open to the whole team/u)
  // That room is not the run's own conversation, so it is not the Personal Assistant's to use either.
  await assert.rejects(assertTableWriteShareable({ ...run, agentKind: 'personal_assistant' } as BuiltinToolRuntimeContext,
    'table_import', { scopeType: 'project', scopeId: BIDS }, probe.list()), /a conversation not every member/u)
})
