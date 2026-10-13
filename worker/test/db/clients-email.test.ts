import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect, createServer, type Socket } from 'node:net'
import test from 'node:test'

import {
  buildOutboundMime, closeSmtpSession, parseInboundEmail, runSmtpHandshake, sendOverSmtp, SmtpError,
} from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema, CLIENTS_REPLY_PURPOSE, RunExecuteJobPayloadSchema,
  type ConnectedMailMessage, type CommsEndpointSyncJobPayload,
} from '@nessie/schemas'
import {
  authorizeCommsMailboxAgent, listCommsEndpointAgentCandidates, sendCommsMailboxReply, setCommsEndpointAgentAccess,
  syncCommsMailboxEndpoint, type ConnectedMailDeps,
} from '@nessie/team-admin'

import { queueClientsReplyRun } from '../../src/control/clients-reply-run.js'
import { syncEnrolledCommsEndpoint } from '../../src/control/comms-endpoint-sync.js'
import { evaluateClientsSendGate } from '../../src/run/execute/clients-send-gate.js'
import { revalidateClientsReplyRunAdmission } from '../../src/run/execute/clients-reply-admission.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { dispatchClientsTool } from '../../src/run/clients-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { hashJsonValue, truncateToolResult } from '../../src/run/tool-util.js'
import { redactToolOriginalOutput } from '../../src/run/tool-original-output.js'
import { withClients, type ClientsFixture } from './clients-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

type MailFixture = ClientsFixture & {
  endpointId: string; mailboxId: string; teamId: string; address: string
  providerCalls: { list: number; body: number }
  sync: (messages: ConnectedMailMessage[], history?: boolean, endpointId?: string,
    scope?: Omit<CommsEndpointSyncJobPayload, 'endpointId'>)
    => ReturnType<typeof syncCommsMailboxEndpoint>
  activate: () => Promise<void>
}

const withEmail = (run: (fixture: MailFixture) => Promise<void>) => withClients(async (base) => {
  const { prisma, organizationId, memberId, agentId } = base
  const { teamId } = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: base.facebookEndpointId } })
  await prisma.agent.update({ where: { id: agentId }, data: { teamId } })
  await prisma.teamMember.create({ data: { teamId, userId: memberId } })
  const mailbox = await prisma.mailboxConnection.create({ data: {
    mailAutomationSettings: { version: 1, teams: { [teamId]: { defaultAction: agentId,
      folderActions: {}, routingTriggerIds: {} } } },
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
    providerCalls: { list: 0, body: 0 },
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
})

databaseTest('shared folder arrivals reuse the granted responder and current folder policy gates body reads and queued work',
  async () => {
    await withEmail(async (fixture) => {
      await fixture.grant('draft', fixture.endpointId)
      await fixture.activate()
      const folder = 'Projects/Podpora'
      const scope = { folder, uidFrom: 210, uidUntil: 211, uidValidity: 7, automationExcluded: true }
      let providerCalls = 0
      await syncEnrolledCommsEndpoint({ prisma: fixture.prisma, encryptionSecret: META_WORKER_ENCRYPTION,
        syncMailbox: async () => { providerCalls += 1; throw new Error('Excluded folders must stop before body reads') },
      }, { endpointId: fixture.endpointId, ...scope })
      assert.equal(providerCalls, 0, 'provider structural Spam/Junk placement defaults to no action')
      const settings = (action: string) => ({ version: 1, teams: { [fixture.teamId]: {
        defaultAction: 'inherit', folderActions: { [folder]: action }, routingTriggerIds: {},
      } } })
      await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
        data: { mailAutomationSettings: settings(fixture.agentId) } })
      await fixture.prisma.commsEndpoint.update({ where: { id: fixture.endpointId },
        data: { liveCursor: 'inbox-cursor', historyCursor: 'manual-inbox-history' } })
      await fixture.sync([message({ id: '210' })], false, fixture.endpointId, scope)
      assert.equal(fixture.providerCalls.body, 1)
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.endpointId } })
      assert.equal(endpoint.liveCursor, 'inbox-cursor')
      assert.equal(endpoint.historyCursor, 'manual-inbox-history')
      const conversation = await conversationOf(fixture)
      const stream = await fixture.prisma.commsStream.findFirstOrThrow({ where: { endpointId: fixture.endpointId } })
      assert.equal(stream.providerFolderId, folder)
      assert.equal(stream.mailAutomationExcluded, true)
      assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 1)
      const job = await fixture.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['agentId'], equals: fixture.agentId } } })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      const context = { agent: { id: fixture.agentId }, commsConversationId: conversation.id } as RunContext
      assert.equal(await revalidateClientsReplyRunAdmission(fixture.prisma, context, payload), 'admitted')
      for (const changed of ['none', randomUUID()]) {
        await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
          data: { mailAutomationSettings: settings(changed) } })
        assert.equal(await revalidateClientsReplyRunAdmission(fixture.prisma, context, payload), 'cancelled')
      }
    })
  })

const message = (input: Partial<ConnectedMailMessage> = {}): ConnectedMailMessage => ({
  id: randomUUID(), threadId: 'mail-thread', from: 'customer@example.test', to: ['support@example.test'], cc: [],
  subject: 'Support request', receivedAt: '1999-01-01T00:00:00.000Z',
  arrivedAt: new Date(Date.now() + 1_000).toISOString(),
  body: 'Dobrý den, helo wher is my ordr??', bodyFormat: 'text', blockedRemoteContent: false,
  attachments: [], messageId: `${randomUUID()}@example.test`, inReplyTo: null, ...input,
})

const conversationOf = async (fixture: MailFixture) => fixture.prisma.commsConversation.findFirstOrThrow({
  where: { organizationId: fixture.organizationId, streams: { some: { stream: { endpointId: fixture.endpointId } } } },
})

const replyToken = async (context: BuiltinToolRuntimeContext): Promise<string> => {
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

/** Real SMTP framing on a socket; production still uses its vetted DNS/TLS dialer. */
const withSmtp = async (run: (send: NonNullable<ConnectedMailDeps['sendMailbox']>, received: string[]) => Promise<void>) => {
  const received: string[] = []
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    socket.write('220 mail.example.test ESMTP\r\n')
    let buffer = ''
    let data: string | null = null
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) break
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data !== null) {
          if (line === '.') { received.push(data); data = null; socket.write('250 queued\r\n') }
          else data += `${line}\r\n`
        } else if (line.startsWith('EHLO')) socket.write('250-mail.example.test\r\n250 AUTH PLAIN\r\n')
        else if (line.startsWith('AUTH')) socket.write('235 authenticated\r\n')
        else if (line === 'DATA') { data = ''; socket.write('354 continue\r\n') }
        else if (line === 'QUIT') socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const send: NonNullable<ConnectedMailDeps['sendMailbox']> = async (endpoints, mail) => {
    const socket = connect({ host: '127.0.0.1', port: (server.address() as { port: number }).port })
    const session = await runSmtpHandshake(socket, endpoints.smtp,
      { username: endpoints.username, password: endpoints.password },
      { timeoutMs: 2_000, clientName: 'nessie-email-test' })
    try { await sendOverSmtp(session, { from: endpoints.address, recipients: mail.to,
      mime: buildOutboundMime({ ...mail, fromAddress: endpoints.address }) }) }
    finally { closeSmtpSession(session) }
  }
  try { await run(send, received) } finally {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

databaseTest('draft arrivals wake the agent but an unapproved direct reply never reaches SMTP', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('draft', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const run = await fixture.prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
    const job = await fixture.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.deepEqual(actor.actionContext.billingOrigin, { userId: fixture.memberId })
    assert.equal(actor.actionContext.effectiveUserId, undefined)
    const context = fixture.toolContext({ conversationId: conversation.id, runId: run.id })
    let smtp = 0
    context.commsMailboxSend = async () => { smtp += 1 }
    await assert.rejects(runClientsReplyTool(context, { replyToken: await replyToken(context), text: 'Navrhuji odpověď.' }),
      /could not be sent/)
    assert.equal(smtp, 0)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId: conversation.id, kind: 'outbound' } }), 0)
  })
})

databaseTest('only the consumed exact human approval permits an explicit send of a reviewed draft', async () => {
  await withEmail(async (fixture) => {
    const { prisma, agentId, organizationId } = fixture
    await fixture.grant('draft', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const parked = await prisma.run.findFirstOrThrow({ where: { agentId } })
    const continued = await prisma.run.create({ data: { agentId, threadId: parked.threadId,
      continuationOfRunId: parked.id, status: 'running' } })
    const context = fixture.toolContext({ conversationId: conversation.id, runId: continued.id })
    const receipt = await replyToken(context)
    const readCall = await prisma.toolCall.create({ data: { runId: parked.id, agentId,
      toolName: 'clients_read', inputSummary: '{}', outputPreview: `replyToken: ${receipt}`,
      success: true, startedAt: new Date(), endedAt: new Date() } })
    const durableRead = await prisma.toolCall.findUniqueOrThrow({ where: { id: readCall.id } })
    const args = { replyToken: /replyToken: (\S+)/.exec(durableRead.outputPreview!)![1]!,
      text: 'Here is the reviewed answer.' }
    const approval = await prisma.approvalRequest.create({ data: { organizationId, agentId, runId: parked.id,
      requesterId: agentId, action: 'tool.invoke', reason: 'Review this draft', status: 'approved',
      requiredApproverUserId: fixture.memberId, resolverId: fixture.memberId, resolvedAt: new Date(), continuationToken: 'fixture-approval-proof',
      expiresAt: new Date(Date.now() + 60_000), toolName: 'clients_reply', toolCallId: context.toolCallId,
      argsHash: hashJsonValue(args), proofConsumedAt: new Date() } })
    context.actorContext.approval = { approvalId: approval.id, approvalProof: approval.continuationToken }
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await assert.rejects(runClientsReplyTool(context, { ...args, text: 'Changed unreviewed words.' }), /could not be sent/)
      assert.equal(received.length, 0)
      await runClientsReplyTool(context, args)
      assert.equal(received.length, 1, 'an explicit human-approved send uses the ordinary durable transport')
    })
  })
})

databaseTest('auto to draft revocation between reply claim and SMTP admission prevents dispatch', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'inbound' } })
    let checks = 0
    let smtp = 0
    await assert.rejects(sendCommsMailboxReply(fixture.prisma, {
      organizationId: fixture.organizationId, conversationId: conversation.id, streamId: inbound.streamId!,
      inReplyToMessageId: inbound.id, idempotencyKey: randomUUID(), body: 'This was automatic.',
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'agent', agentId: fixture.agentId }, authorize: async () => {
        checks += 1
        if (checks === 2) await fixture.grant('draft', fixture.endpointId)
        return true
      },
    }, { encryptionSecret: META_WORKER_ENCRYPTION, sendMailbox: async () => { smtp += 1 } }))
    assert.equal(smtp, 0)
    assert.equal((await fixture.prisma.commsMessage.findFirstOrThrow({ where: {
      conversationId: conversation.id, kind: 'outbound' } })).deliveryState, 'failed')
  })
})

databaseTest('new email intake commits an agent wake, reads a token, sends once over SMTP and settles the obligation', async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, endpointId, agentId } = fixture
    await fixture.grant('auto', endpointId)
    await fixture.activate()
    const inbound = message()
    const synced = await fixture.sync([inbound])
    assert.equal(synced.historyComplete, true)
    const conversation = await conversationOf(fixture)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: conversation.agentThreadId! } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    assert.equal(actor.actionContext.effectiveUserId, undefined)
    const context = fixture.toolContext({ conversationId: conversation.id, runId: run.id })
    const token = await replyToken(context)
    const room = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    const gateContext = { agent: { id: agentId }, channel: { organizationId },
      commsConversationId: conversation.id, consumedSources: context.consumedSources } as unknown as RunContext
    const gate = await evaluateClientsSendGate(prisma, gateContext, {
      args: { replyToken: token }, purpose: CLIENTS_REPLY_PURPOSE,
    })
    assert.equal(gate.required, false)
    assert.ok(room.roomChannelId)
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      const result = await runClientsReplyTool(context, { replyToken: token, text: "Hello, I'm a good helper." })
      assert.equal(result.outputPreview, 'Sent to the customer.')
      const replay = await runClientsReplyTool(context, { replyToken: token, text: "Hello, I'm a good helper." })
      assert.equal(replay.outputPreview, 'Sent to the customer.')
      assert.equal(received.length, 1)
      assert.match(received[0]!, /^Auto-Submitted: auto-replied$/m)
      assert.ok(received[0]!.includes(`In-Reply-To: <${inbound.messageId}>`))
      assert.equal((await parseInboundEmail(received[0]!)).textBody, "Hello, I'm a good helper.")
    })
    const outbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id, kind: 'outbound' } })
    assert.equal(outbound.authorAgentId, agentId)
    assert.equal(outbound.authorUserId, null)
    assert.equal(outbound.deliveryState, 'sent')
    const answered = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id, kind: 'inbound' } })
    assert.ok(answered.repliedAt)
    await fixture.sync([inbound])
    assert.equal(await prisma.run.count({ where: { agentId } }), 1, 'duplicate intake does not wake again')
  })
})

databaseTest('empty and short baselines complete; activation does not replay history, own sends or RFC automatic mail', async () => {
  await withEmail(async (fixture) => {
    assert.equal((await fixture.sync([])).historyComplete, true)
    const old = message({ arrivedAt: new Date(Date.now() - 3_600_000).toISOString(),
      receivedAt: '2099-01-01T00:00:00.000Z' })
    await fixture.sync([old])
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    const suppressed = [old, message({ from: fixture.address }), message({ automated: true }),
      message({ arrivedAt: null }), message({ messageId: null })]
    await fixture.sync(suppressed)
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0)
    await fixture.sync([message()], true)
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'history flag cannot wake')
    await fixture.sync([...suppressed, message({ receivedAt: '1999-01-01T00:00:00.000Z' })])
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 1,
      'first fresh trusted arrival wakes despite old RFC Date')
  })
})

databaseTest('a person uses the shared email reply claim without an agent role or automatic-response header', async () => {
  await withEmail(async (fixture) => {
    await fixture.activate()
    await fixture.sync([message()])
    let conversation = await conversationOf(fixture)
    await fixture.prisma.commsConversation.update({ where: { id: conversation.id },
      data: { assignedUserId: fixture.memberId } })
    conversation = await conversationOf(fixture)
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'inbound' } })
    const input = { organizationId: fixture.organizationId, conversationId: conversation.id,
      streamId: inbound.streamId!, inReplyToMessageId: inbound.id, idempotencyKey: randomUUID(),
      body: 'Here is the answer.', expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'person' as const, userId: fixture.memberId }, authorize: async () => true }
    await withSmtp(async (sendMailbox, received) => {
      const deps = { encryptionSecret: META_WORKER_ENCRYPTION, sendMailbox }
      const sent = await sendCommsMailboxReply(fixture.prisma, input, deps)
      assert.equal(sent.deliveryState, 'sent')
      assert.equal((await sendCommsMailboxReply(fixture.prisma, input, deps)).messageId, sent.messageId)
      assert.equal(received.length, 1)
      assert.ok(!received[0]!.includes('Auto-Submitted:'))
      const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: sent.messageId } })
      assert.equal(row.authorUserId, fixture.memberId)
      assert.equal(row.authorAgentId, null)
    })
  })
})

databaseTest('email delegation refuses foreign/private agents and revocation, read-only and person takeover prevent SMTP', async () => {
  await withEmail(async (fixture) => {
    const { prisma, endpointId, agentId, organizationId, memberId } = fixture
    const otherTeam = await prisma.team.create({ data: { projectId: (await prisma.team.findUniqueOrThrow({
      where: { id: fixture.teamId } })).projectId, name: 'Other team' } })
    await prisma.agent.update({ where: { id: agentId }, data: { teamId: otherTeam.id } })
    const candidates = await listCommsEndpointAgentCandidates(prisma, { organizationId, endpointId,
      teamId: fixture.teamId, viewerUserId: memberId })
    assert.equal(candidates.agents.some((agent) => agent.agentId === agentId), false)
    await assert.rejects(fixture.grant('auto', endpointId), /cannot answer/)
    await prisma.agent.update({ where: { id: agentId }, data: { teamId: fixture.teamId, visibility: 'private' } })
    await assert.rejects(fixture.grant('auto', endpointId), /cannot answer/)
    await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team' } })
    await fixture.grant('auto', endpointId)
    await fixture.sync([message()])
    assert.equal(await prisma.run.count({ where: { agentId } }), 0, 'read-only cannot wake a sending agent')
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: conversation.id })
    let smtp = 0
    context.commsMailboxSend = async () => { smtp += 1 }
    let token = await replyToken(context)
    await prisma.commsConversation.update({ where: { id: conversation.id }, data: { assignedUserId: memberId } })
    await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'Hello' }), /could not be sent|handling/)
    assert.equal(smtp, 0)
    await prisma.commsConversation.update({ where: { id: conversation.id }, data: { assignedUserId: null } })
    token = await replyToken(context)
    await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: { endpointId, userId: memberId } } })
    assert.equal(await authorizeCommsMailboxAgent(prisma, { endpointId, agentId }), false)
    await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'Hello' }), /not been added|could not be sent/)
    assert.equal(smtp, 0)
    await assert.rejects(setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId,
      actorUserId: memberId, mode: 'auto' }), /Endpoint not found/)
  })
})

databaseTest('ambiguous SMTP delivery keeps the claim and a replay never dispatches it twice', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: conversation.id })
    let calls = 0
    context.commsMailboxSend = async () => { calls += 1; throw new SmtpError('lost after DATA', null, 'transient', true) }
    const token = await replyToken(context)
    await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'Hello' }), /may or may not|Do not send/)
    const replay = await runClientsReplyTool(context, { replyToken: token, text: 'Hello' })
    assert.match(replay.outputPreview, /may or may not/)
    assert.equal(calls, 1)
    const stream = await fixture.prisma.commsStream.findFirstOrThrow({ where: { endpointId: fixture.endpointId } })
    assert.ok(stream.sendClaimId)
    const outbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'outbound' } })
    assert.equal(outbound.deliveryState, 'delivery_unknown')
  })
})


databaseTest('forwarded copy imported first does not wake; explicitly addressed channel sends the only correct From', async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, teamId, memberId, agentId } = fixture
    const copy = await prisma.mailboxConnection.create({ data: { organizationId, teamId, label: 'Forwarded support',
      address: `forwarded-${randomUUID()}@example.test`, username: 'copy@example.test',
      imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465, status: 'active' } })
    const copiedEndpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId,
      provider: 'email', mailboxConnectionId: copy.id, externalAccountId: copy.id, address: copy.address,
      label: 'Forwarded support', status: 'active', senderActivatedAt: new Date(), monitorUserId: memberId,
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } } } })
    await fixture.grant('auto', fixture.endpointId)
    await fixture.grant('auto', copiedEndpoint.id)
    await fixture.activate()
    const incoming = message({ to: [fixture.address] })
    await fixture.sync([incoming], false, copiedEndpoint.id)
    assert.equal(await prisma.run.count({ where: { agentId } }), 0, 'forwarded copy does not choose the sender')
    const copied = await prisma.commsMessage.findFirstOrThrow({ where: { stream: { endpointId: copiedEndpoint.id } } })
    assert.ok(copied.noReplyNeededAt)
    await fixture.sync([incoming])
    assert.equal(await prisma.run.count({ where: { agentId } }), 1)
    const original = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: original.id })
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await runClientsReplyTool(context, { replyToken: await replyToken(context), text: "Hello, I'm a good helper." })
      assert.equal(received.length, 1)
      assert.ok(received[0]!.includes(`From: ${fixture.address}`))
    })
  })
})
