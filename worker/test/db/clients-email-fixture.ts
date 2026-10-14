import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import type { ConnectedMailMessage, CommsEndpointSyncJobPayload } from '@nessie/schemas'
import { syncCommsMailboxEndpoint } from '@nessie/team-admin'
import { queueClientsReplyRun } from '../../src/control/clients-reply-run.js'
import { syncEnrolledCommsEndpoint } from '../../src/control/comms-endpoint-sync.js'
import { withClients, type ClientsFixture } from './clients-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

/** Shared email fixture: real intake, current manager authority and customer-owned wake. */
export type MailFixture = ClientsFixture & {
  endpointId: string; mailboxId: string; teamId: string; address: string
  providerCalls: { list: number; body: number }
  sync: (messages: ConnectedMailMessage[], history?: boolean, endpointId?: string,
    scope?: Omit<CommsEndpointSyncJobPayload, 'endpointId'>)
    => ReturnType<typeof syncCommsMailboxEndpoint>
  activate: () => Promise<void>
}

export const withEmail = (run: (fixture: MailFixture) => Promise<void>) => withClients(async (base) => {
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
