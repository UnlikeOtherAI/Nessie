import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import type { resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { UoaRosterDeps } from '@nessie/team-admin'
import type { ConnectedMailMessage, CommsEndpointSyncJobPayload } from '@nessie/schemas'
import { syncCommsMailboxEndpoint } from '@nessie/team-admin'
import { queueClientsReplyRun } from '../../src/control/clients-reply-run.js'
import { syncEnrolledCommsEndpoint } from '../../src/control/comms-endpoint-sync.js'
import { dispatchClientsTool } from '../../src/run/clients-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { hashJsonValue, truncateToolResult } from '../../src/run/tool-util.js'
import { redactToolOriginalOutput } from '../../src/run/tool-original-output.js'
import { withClients, type ClientsFixture } from './clients-fixture.js'
import type { WorkerMetaFixtureOptions } from './comms-meta-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

export type MailFixture = ClientsFixture & {
  endpointId: string; mailboxId: string; teamId: string; address: string
  uoaEntitlementDeps?: ResolveLiveEntitlementsDeps
  providerCalls: { list: number; body: number }
  sync: (messages: ConnectedMailMessage[], history?: boolean, endpointId?: string,
    scope?: Omit<CommsEndpointSyncJobPayload, 'endpointId'>)
    => ReturnType<typeof syncCommsMailboxEndpoint>
  activate: () => Promise<void>
}
export type MailFixtureOptions = WorkerMetaFixtureOptions & {
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
  resolveEntitlementDeps?: ResolveLiveEntitlementsDeps
  uoaRosterDeps?: UoaRosterDeps
}
export const withEmail = (
  run: (fixture: MailFixture) => Promise<void>, options: MailFixtureOptions = {},
) => withClients(async (base) => {
  const { prisma, organizationId, memberId, agentId } = base
  const { teamId } = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: base.facebookEndpointId } })
  await prisma.agent.update({ where: { id: agentId }, data: { teamId } })
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId, teamId, label: 'Support', address: `support-${randomUUID()}@example.test`,
    username: 'support@example.test', imapHost: 'mail.example.test', imapPort: 993,
    smtpHost: 'mail.example.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active',
    credential: { create: { secretCiphertext: sealSecret(META_WORKER_ENCRYPTION,
      'synthetic-fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential), keyVersion: 'ci-test' } },
  } })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId, teamId, mailboxConnectionId: mailbox.id, externalAccountId: mailbox.id,
    provider: 'email', address: mailbox.address, label: 'Support', status: 'read_only', monitorUserId: memberId,
    createdAt: new Date(Date.now() - 86_400_000),
    grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } },
  } })
  const fixture: MailFixture = {
    ...base, endpointId: endpoint.id, mailboxId: mailbox.id, teamId, address: mailbox.address,
    ...(options.resolveEntitlementDeps ? { uoaEntitlementDeps: options.resolveEntitlementDeps } : {}),
    providerCalls: { list: 0, body: 0 },
    toolContext: (contextInput) => {
      const context = base.toolContext(contextInput)
      if (options.resolveEntitlementDeps) context.uoaEntitlementDeps = options.resolveEntitlementDeps
      if (options.uoaRosterDeps) context.uoaRosterDeps = options.uoaRosterDeps
      return context
    },
    activate: async () => { await prisma.commsEndpoint.update({ where: { id: endpoint.id },
      data: { status: 'active', senderActivatedAt: new Date() } }) },
    sync: async (messages, history = false, selectedEndpointId = endpoint.id, scope) => {
      const provider = {
        listThreads: async (_database: unknown, _actor: unknown, input: { folder?: string; uidRange?: unknown }) => {
          fixture.providerCalls.list += 1
          if (scope?.folder) {
            assert.equal(input.folder, scope.folder)
            assert.deepEqual(input.uidRange, { uidFrom: scope.uidFrom, uidUntil: scope.uidUntil,
              uidValidity: scope.uidValidity })
          }
          return { items: messages.length ? [{ id: 'mail-thread', subject: 'Support request',
          participants: ['customer@example.test'], snippet: 'Hello', receivedAt: messages.at(-1)!.receivedAt,
          unread: true, hasAttachments: false, messageCount: messages.length }] : [] }
        },
        readThread: async (_database: unknown, _actor: unknown, input: { folder?: string }) => {
          fixture.providerCalls.body += 1
          assert.equal(input.folder, scope?.folder)
          return { id: 'mail-thread', messages, earlierMessagesMayExist: false }
        },
      }
      if (history) return syncCommsMailboxEndpoint(prisma, {
        endpointId: selectedEndpointId, organizationId, actorUserId: memberId, history, monitorOnly: true,
      }, { ...provider, encryptionSecret: META_WORKER_ENCRYPTION, authorizeRead: async () => 'allowed',
        onEligibleInbound: async (tx, arrival) => { await queueClientsReplyRun(tx, arrival) } })
      let result: Awaited<ReturnType<typeof syncCommsMailboxEndpoint>> | undefined
      await syncEnrolledCommsEndpoint({ prisma, encryptionSecret: META_WORKER_ENCRYPTION,
        realtimeTransport: { publishWs: async () => undefined },
        ...(options.resolveEntitlements ? { resolveEntitlements: options.resolveEntitlements } : {}),
        ...(options.resolveEntitlementDeps ? { resolveEntitlementDeps: options.resolveEntitlementDeps } : {}),
        syncMailbox: async (database, input, deps) => {
          result = await syncCommsMailboxEndpoint(database, input, { ...deps, ...provider })
          return result
        },
      }, { endpointId: selectedEndpointId, ...scope })
      assert.ok(result, 'the production worker must complete this authorized receive job')
      return result
    },
  }
  await run(fixture)
}, options)

export const message = (input: Partial<ConnectedMailMessage> = {}): ConnectedMailMessage => ({
  id: randomUUID(), threadId: 'mail-thread', from: 'customer@example.test', to: ['support@example.test'], cc: [],
  subject: 'Support request', receivedAt: '1999-01-01T00:00:00.000Z',
  arrivedAt: new Date(Date.now() + 1_000).toISOString(),
  body: 'Dobrý den, helo wher is my ordr??', bodyFormat: 'text', blockedRemoteContent: false,
  attachments: [], messageId: `${randomUUID()}@example.test`, inReplyTo: null, ...input,
})

export const conversationOf = async (fixture: MailFixture) => fixture.prisma.commsConversation.findFirstOrThrow({
  where: { organizationId: fixture.organizationId, streams: { some: { stream: { endpointId: fixture.endpointId } } } },
})

export const replyToken = async (context: BuiltinToolRuntimeContext): Promise<string> => {
  const read = await dispatchClientsTool('clients_read', {}, context, '{}')
  assert.ok(read?.success, 'the actual dispatcher must successfully read the conversation')
  // The loop and durable evidence writer scan again after builtin dispatch.
  const output = redactToolOriginalOutput(truncateToolResult(read.output))
  assert.equal(output, read.output, 'the receipt must survive every credential-redaction boundary')
  const token = /replyToken: (\S+)/.exec(output)?.[1]
  assert.ok(token, 'clients_read must expose a complete reply receipt to the model')
  assert.match(output, /no provider reply deadline/)
  return token
}

/** A consumed, exact human decision and its real continuation, never an actor-supplied flag. */
export const approveEmailReply = async (
  fixture: MailFixture, context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
  sourceRunId?: string,
) => {
  const conversationId = context.runContext?.commsConversationId
  assert.ok(conversationId)
  const conversation = await fixture.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
  if (!sourceRunId) assert.ok(conversation.agentThreadId)
  // Generic Inbox intake owns its original run; it must not manufacture a Clients wake thread to approve a reply.
  const parked = sourceRunId ? await fixture.prisma.run.findFirstOrThrow({ where: {
    id: sourceRunId, agentId: fixture.agentId, thread: { channel: { organizationId: fixture.organizationId } },
  } }) : await fixture.prisma.run.findFirstOrThrow({ where: {
    agentId: fixture.agentId, threadId: conversation.agentThreadId, continuationOfRunId: null,
  } })
  const continued = await fixture.prisma.run.create({ data: { agentId: fixture.agentId,
    threadId: parked.threadId, continuationOfRunId: parked.id, status: 'running' } })
  context.run = { ...context.run, id: continued.id, threadId: parked.threadId }
  const approval = await fixture.prisma.approvalRequest.create({ data: {
    organizationId: fixture.organizationId, agentId: fixture.agentId, runId: parked.id,
    requesterId: fixture.agentId, action: 'tool.invoke', reason: 'Human-reviewed email', status: 'approved',
    requiredApproverUserId: fixture.memberId, resolverId: fixture.memberId, resolvedAt: new Date(),
    continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000), toolName: 'clients_reply',
    toolCallId: context.toolCallId, argsHash: hashJsonValue(args), proofConsumedAt: new Date(),
  } })
  context.actorContext.approval = { approvalId: approval.id, approvalProof: approval.continuationToken }
  return approval
}

export { withSmtp } from './clients-email-smtp-fixture.js'
