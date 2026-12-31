import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { sealSecret } from '@nessie/comms-connect'

import {
  mailboxSendExecutionId,
  runMailboxSendTool,
} from '../src/run/pa-tools/mailbox-tools.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { createMailboxReachDelegates } from '../src/run/pa-tools/mailbox-reach.fixture.js'

const ids = {
  agent: '00000000-0000-4000-8000-000000000201',
  channel: '00000000-0000-4000-8000-000000000202',
  connection: '00000000-0000-4000-8000-000000000203',
  owner: '00000000-0000-4000-8000-000000000204',
  organization: '00000000-0000-4000-8000-000000000205',
}

const runId = '00000000-0000-4000-8000-000000000206'
const toolCallId = 'provider-call:durable-1'
const encryptionRing = {
  activeVersion: 'test-rotation',
  keys: { 'test-rotation': 'test-secret-for-mailbox-ring-root' },
  legacyKey: 'test-secret-for-mailbox-ring-root',
} as const

const connection = {
  address: 'support@example.test',
  createdAt: new Date('2026-09-04T00:00:00Z'),
  createdByUserId: ids.owner,
  id: ids.connection,
  imapHost: '127.0.0.1',
  imapPort: 1,
  imapSecurity: 'tls',
  label: 'Support',
  lastVerifiedAt: null,
  organizationId: ids.organization,
  ownerUserId: null,
  smtpHost: '127.0.0.1',
  smtpPort: 1,
  smtpSecurity: 'tls',
  status: 'active',
  statusReason: null,
  teamId: '00000000-0000-4000-8000-000000000207',
  updatedAt: new Date('2026-09-04T00:00:00Z'),
  username: 'support@example.test',
}

const mailboxDelegates = () => createMailboxReachDelegates({
  agent: { id: ids.agent, organizationId: ids.organization }, connections: () => [connection],
  grants: () => [{ connectionId: ids.connection, agentId: ids.agent, grantedByUserId: ids.owner }],
})

const buildContext = (prisma: PrismaClient): BuiltinToolRuntimeContext => ({
  actorContext: {
    actionContext: { effectiveUserId: null, requestId: 'request-1' },
    actor: { actorId: ids.agent, actorType: 'agent' },
    tenant: { organizationId: ids.organization, teamId: connection.teamId },
  },
  agentId: ids.agent,
  agentKind: 'shared',
  channel: { id: ids.channel, organizationId: ids.organization,
    owningTeamId: connection.teamId, systemChannelType: null },
  ledgerIdentity: null,
  prisma,
  realtimeTransport: {} as never,
  run: { id: runId, messageId: 'message-1', threadId: 'thread-1' },
  toolCallId,
})

test('agent mailbox_send replays one stable Message-ID and never resends an ambiguous SMTP outcome', async () => {
  let action: Record<string, unknown> | undefined
  let credentialReads = 0
  const creates: Record<string, unknown>[] = []
  const prisma: PrismaClient = {
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(prisma),
    ...mailboxDelegates(),
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: {
      findUnique: async () => {
        credentialReads += 1
        return { secretCiphertext: sealSecret(encryptionRing, 'password', 'mailbox.credential') }
      },
    },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        creates.push(create)
        action ??= { ...create, state: 'ready' }
        return action
      },
      update: async () => action,
      updateMany: async ({ data, where }: { data: Record<string, unknown>; where: { state?: string } }) => {
        if (action?.state !== where.state) return { count: 0 }
        action = { ...action, ...data }
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient
  const previousSecret = process.env.NESSIE_AUTH_SECRET
  const previousActiveVersion = process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
  const previousKeyRing = process.env.NESSIE_ENCRYPTION_KEY_RING
  process.env.NESSIE_AUTH_SECRET = 'test-secret'
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = encryptionRing.activeVersion
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify(encryptionRing.keys)
  try {
    // The connection is lost after the message was handed over, so nobody can say whether it left.
    let handedOver = 0
    const context = buildContext(prisma)
    context.commsMailboxSend = async () => { handedOver += 1; throw new Error('connection reset') }
    const send = () => runMailboxSendTool(context, {
      subject: 'Status', text: 'Hello', to: ['recipient@example.test'],
    })
    await assert.rejects(send, /delivery unknown/)
    const firstMessageId = action?.messageId
    await assert.rejects(send, /delivery unknown/)
    assert.equal(action?.state, 'delivery_unknown')
    assert.equal(action?.messageId, firstMessageId)
    assert.equal(credentialReads, 1, 'the delivery_unknown replay returns before credentials are read')
    assert.equal(handedOver, 1)
    assert.equal(creates[0]?.clientRequestId, mailboxSendExecutionId(runId, toolCallId))
    assert.equal(creates[1]?.clientRequestId, mailboxSendExecutionId(runId, toolCallId))
    assert.match(String(firstMessageId), /^nessie-[0-9a-f-]+@example\.test$/)
  } finally {
    if (previousSecret === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = previousSecret
    if (previousActiveVersion === undefined) delete process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION
    else process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = previousActiveVersion
    if (previousKeyRing === undefined) delete process.env.NESSIE_ENCRYPTION_KEY_RING
    else process.env.NESSIE_ENCRYPTION_KEY_RING = previousKeyRing
  }
})

test('the mailbox-send execution identity is stable per run and tool call', () => {
  const first = mailboxSendExecutionId(runId, toolCallId)
  assert.equal(first, mailboxSendExecutionId(runId, toolCallId))
  assert.notEqual(first, mailboxSendExecutionId(runId, 'provider-call:durable-2'))
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('an agent reports a live SMTP action as checking, never as sent', async () => {
  const prisma: PrismaClient = {
    ...mailboxDelegates(),
    commsEndpoint: { findUnique: async () => null },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    mailboxSendAction: { upsert: async ({ create }: { create: Record<string, unknown> }) => ({
      ...create, state: 'dispatching',
    }) },
  } as unknown as PrismaClient
  const previousSecret = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_AUTH_SECRET = 'test-secret'
  try {
    const result = await runMailboxSendTool(buildContext(prisma), {
      subject: 'Status', text: 'Hello', to: ['recipient@example.test'],
    })
    assert.match(result.outputPreview, /still being delivered/)
    assert.doesNotMatch(result.outputPreview, /^Sent from/)
  } finally {
    if (previousSecret === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = previousSecret
  }
})

test('an approved mailbox send transmits the copy the approver read, not a second signing', async () => {
  // What the gate froze: signed with a name the send itself cannot read any more.
  const approved = { text: 'Hello\n\n-- \nAda Lovelace', html: '<div>Hello<br>-- <br>Ada Lovelace</div>' }
  const sent: { html?: string; text: string }[] = []
  let action: Record<string, unknown> | undefined
  const prisma: PrismaClient = {
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(prisma),
    ...mailboxDelegates(),
    commsEndpoint: { findUnique: async () => null },
    approvalRequest: { findFirst: async () => ({ resumeState: { signedMail: approved } }) },
    mailboxConnectionCredential: {
      findUnique: async () => ({ secretCiphertext: sealSecret(encryptionRing, 'password', 'mailbox.credential') }),
    },
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => (action ??= { ...create, state: 'ready' }),
      updateMany: async () => ({ count: 1 }),
    },
  } as unknown as PrismaClient
  const context = buildContext(prisma)
  context.actorContext.approval = { approvalId: 'approval-1', approvalProof: 'proof', approverId: ids.owner } as never
  context.atRestEncryptionKeyRing = encryptionRing
  context.commsMailboxSend = (async (_endpoints: unknown, message: { html?: string; text: string }) => {
    sent.push(message)
  }) as unknown as BuiltinToolRuntimeContext['commsMailboxSend']

  const result = await runMailboxSendTool(context, {
    subject: 'Status', text: 'Hello', to: ['recipient@example.test'],
  })

  assert.match(result.outputPreview, /^Sent from/)
  assert.deepEqual(sent.map(({ html, text }) => ({ html, text })), [{ html: approved.html, text: approved.text }])
})
