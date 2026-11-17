import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { CommsConversationRecordsSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { readConversationRecords } from '../src/services/comms/conversation-records.js'

/*
 * The Inbox's record lines (docs/standards/clients-records.md → "Admin
 * surface"): a proposal carries the whole action as the viewer reads it — the
 * frozen client record, its name and current stage, the assignee's name — and
 * `canDecide` only for somebody who answers or manages the channel.
 */

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000002'
const ENDPOINT = '00000000-0000-4000-8000-000000000003'
const CONVERSATION = '00000000-0000-4000-8000-000000000004'
const MESSAGE = '00000000-0000-4000-8000-000000000005'
const STREAM = '00000000-0000-4000-8000-000000000006'
const AGENT = '00000000-0000-4000-8000-000000000007'
const VIEWER = '00000000-0000-4000-8000-000000000008'
const ASSIGNEE = '00000000-0000-4000-8000-000000000009'
const REFERENCE = { provider: 'deepcrm', teamId: TEAM, objectId: 'contacts', recordId: 'crm-1' }

const entry = (id: string, minute: number, value: Record<string, unknown>) => ({
  id, inboundMessageId: MESSAGE, kind: value['kind'], status: 'awaiting_approval', value,
  approvalRequestId: '00000000-0000-4000-8000-0000000000aa', failureReason: null,
  createdAt: new Date(Date.UTC(2026, 10, 16, 9, minute)),
  settledAt: null, endpointId: ENDPOINT, streamId: STREAM, clientRecordRef: REFERENCE,
  agent: { id: AGENT, name: 'Juno' },
})

/** The entries as the query returns them, newest first; the service draws them oldest first. */
const prismaWith = (grant: boolean) => ({
  commsRecordEntry: { findMany: async () => [
    entry('00000000-0000-4000-8000-0000000000b3', 3, { kind: 'outcome', outcome: 'won' }),
    entry('00000000-0000-4000-8000-0000000000b2', 2, { kind: 'follow_up', assigneeUserId: ASSIGNEE,
      dueDate: '2026-11-24', title: 'Zavolat' }),
    entry('00000000-0000-4000-8000-0000000000b1', 1, { kind: 'stage', stage: 'Nabídka odeslána' }),
  ] },
  commsMessageScreening: { findMany: async () => [] },
  commsEndpointGrant: { findMany: async () => grant ? [{ endpointId: ENDPOINT }] : [] },
  commsStream: { findMany: async () => [{ id: STREAM, customerDisplayName: 'Jana Nováková' }] },
}) as unknown as PrismaClient

const viewer = { actor: { actorId: VIEWER, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: ORG, teamId: TEAM }, actionContext: { requestId: 'r' },
} as unknown as AuthorizedActionContext

test('a proposal is the whole action, and only a channel responder may decide it', async () => {
  const readers = {
    readClient: async () => ({ label: 'Nováková s.r.o.', stage: 'Kvalifikovaný' }),
    readPeople: async () => new Map([[ASSIGNEE, 'Dana Whitfield']]),
  }
  const read = CommsConversationRecordsSchema.parse(await readConversationRecords(prismaWith(true), viewer,
    CONVERSATION, readers))
  const [stage, followUp, outcome] = read.records
  assert.deepEqual(stage?.proposal, { clientRecord: REFERENCE, clientLabel: 'Nováková s.r.o.',
    currentStage: 'Kvalifikovaný', assigneeName: null })
  assert.equal(followUp?.proposal?.assigneeName, 'Dana Whitfield')
  assert.deepEqual([stage?.canDecide, followUp?.canDecide, outcome?.canDecide, outcome?.proposal], [true, true, false,
    null])

  const reader = await readConversationRecords(prismaWith(false), viewer, CONVERSATION, readers)
  assert.deepEqual(reader.records.map((record) => record.canDecide), [false, false, false])
})

test('a CRM or directory that cannot answer leaves the names empty, and the customer\'s label stands in', async () => {
  const read = await readConversationRecords(prismaWith(true), viewer, CONVERSATION, {
    readClient: async () => { throw new Error('CRM down') },
    readPeople: async () => { throw new Error('directory down') },
  })
  assert.deepEqual(read.records[0]?.proposal, { clientRecord: REFERENCE, clientLabel: 'Jana Nováková',
    currentStage: null, assigneeName: null })
  assert.equal(read.records[1]?.proposal?.assigneeName, null, 'so the Inbox offers no Approve for it')
})
