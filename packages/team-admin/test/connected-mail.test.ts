import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { MailDialError, SmtpError } from '@nessie/agent-mail'
import { sealSecret } from '@nessie/comms-connect'

import {
  ConnectedMailError,
  listConnectedMailAccounts,
  listConnectedMailThreads,
} from '../src/connected-mail.js'
import { readMailboxDelivery } from '../src/mailbox-delivery.js'
import {
  resolveStaleMailboxSendDispatches,
  sendConnectedMailboxMail,
} from '../src/mailbox-send-actions.js'

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const CONNECTION_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

test('account listing asks only for the person’s own Google and live team mailbox rows', async () => {
  const seen: unknown[] = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: TEAM_ID }) },
    commsConnection: { findMany: async (args: unknown) => {
      seen.push(args)
      return []
    } },
    mailboxConnection: { findMany: async (args: unknown) => {
      seen.push(args)
      return []
    } },
  } as unknown as PrismaClient
  assert.deepEqual(await listConnectedMailAccounts(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }), [])
  assert.match(JSON.stringify(seen[0]), new RegExp(`"ownerUserId":"${USER_ID}"`))
  assert.match(JSON.stringify(seen[0]), new RegExp(`"organizationId":"${ORGANIZATION_ID}"`))
  assert.match(JSON.stringify(seen[1]), new RegExp(`"teamId":"${TEAM_ID}"`))
})

test('a bound team needs current UOA admission to list shared mail alongside private mail', async () => {
  const mailboxQueries: unknown[] = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    team: { findFirst: async ({ where }: { where: { externalTeamId: { in: string[] } } }) =>
      where.externalTeamId.in.includes('sales') ? { id: TEAM_ID } : null },
    commsConnection: { findMany: async () => [] },
    mailboxConnection: { findMany: async (query: unknown) => { mailboxQueries.push(query); return [] } },
  } as unknown as PrismaClient
  const actor = { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }
  await listConnectedMailAccounts(prisma, actor)
  await listConnectedMailAccounts(prisma, { ...actor, uoaTeamRoles: { other: 'owner' } })
  await listConnectedMailAccounts(prisma, { ...actor, uoaTeamRoles: { sales: 'member' } })
  const owned = { ownerUserId: USER_ID, teamId: null }
  const shared = { ownerUserId: null, teamId: TEAM_ID, clientsOnly: false }
  assert.deepEqual(mailboxQueries, [[owned], [owned], [owned, shared]].map((OR) => ({
    where: { organizationId: ORGANIZATION_ID, OR },
  })))
})

test('account listing classifies non-active mailbox credentials without exposing an unknown state', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: TEAM_ID }) },
    commsConnection: { findMany: async () => [] },
    mailboxConnection: { findMany: async () => [{
      address: 'support@example.test', id: CONNECTION_ID, label: 'Support', ownerUserId: null,
      status: 'disabled',
    }] },
  } as unknown as PrismaClient
  const accounts = await listConnectedMailAccounts(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  })
  assert.deepEqual(accounts, [{
    address: 'support@example.test', canCompose: false, canRead: false, canSend: false,
    id: CONNECTION_ID, label: 'Support', scope: 'shared', source: 'mailbox', status: 'disabled',
  }])
})

test('a Gmail 401 transitions the selected live connection to reauthorization', async () => {
  const updates: unknown[] = []
  const health: unknown[][] = []
  const prisma = {
    commsConnection: {
      findMany: async () => [{
        disabledCapabilities: [], grantedScopes: [READ_SCOPE], id: CONNECTION_ID, status: 'active',
      }],
      findUnique: async () => ({
        credential: {
          accessTokenCiphertext: sealSecret('test-secret', 'access-token', 'comms.credential'),
          expiresAt: null,
          refreshTokenCiphertext: null,
        },
        disabledCapabilities: [], externalTenantId: 'tenant', externalUserId: 'person@example.test',
        grantedScopes: [READ_SCOPE], id: CONNECTION_ID, organizationId: ORGANIZATION_ID,
        ownerUserId: USER_ID, provider: 'google', status: 'active',
      }),
      updateMany: async (args: unknown) => { updates.push(args); return { count: 1 } },
    },
    // The transition also records the account's health for its owner's alert.
    $queryRaw: async (query: { values?: unknown[] }) => { health.push(query.values ?? []); return [] },
  } as unknown as PrismaClient
  await assert.rejects(
    () => listConnectedMailThreads(prisma, { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }, {
      accountId: CONNECTION_ID, pageSize: 25, source: 'gmail',
    }, {
      encryptionSecret: 'test-secret',
      fetchImpl: async () => ({
        json: async () => ({ error: { message: 'expired' } }), ok: false, status: 401,
        text: async () => '{"error":{"message":"expired"}}',
      }),
    }),
    (error: unknown) => error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION',
  )
  assert.deepEqual(updates, [{
    data: { status: 'needs_reauthorization' },
    where: { id: CONNECTION_ID, status: { not: 'disconnected' } },
  }])
  assert.deepEqual(health.map((values) => values.slice(0, 2)), [['sign_in_again', CONNECTION_ID]])
})

test('disconnecting during a Gmail listing withholds the late provider result', async () => {
  let connected = true
  const prisma = { commsConnection: {
    findMany: async () => connected ? [{
      disabledCapabilities: [], grantedScopes: [READ_SCOPE], id: CONNECTION_ID, status: 'active',
    }] : [],
    findUnique: async () => ({
      credential: {
        accessTokenCiphertext: sealSecret('test-secret', 'access-token', 'comms.credential'),
        expiresAt: null, refreshTokenCiphertext: null,
      },
      disabledCapabilities: [], externalTenantId: 'tenant', externalUserId: 'person@example.test',
      grantedScopes: [READ_SCOPE], id: CONNECTION_ID, organizationId: ORGANIZATION_ID,
      ownerUserId: USER_ID, provider: 'google', status: 'active',
    }),
  } } as unknown as PrismaClient
  await assert.rejects(() => listConnectedMailThreads(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }, { accountId: CONNECTION_ID, pageSize: 25, source: 'gmail' }, {
    encryptionSecret: 'test-secret',
    fetchImpl: async () => {
      connected = false
      return { json: async () => ({ threads: [] }), ok: true, status: 200, text: async () => '{}' }
    },
  }), (error: unknown) => error instanceof ConnectedMailError && error.code === 'NOT_FOUND')
})

/** One private mailbox and its send action, with whatever its server does when it is handed an email. */
const smtpAttempt = (sendMailbox: () => Promise<void>) => {
  let action: Record<string, unknown> | undefined
  const sends: unknown[] = []
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
    ownershipRevision: 0, teamId: null,
    address: 'owner@example.test', imapHost: '127.0.0.1', imapPort: 1, imapSecurity: 'tls',
    smtpHost: '127.0.0.1', smtpPort: 1, smtpSecurity: 'tls', username: 'owner@example.test',
  }
  const mailboxSendAction = {
    upsert: async ({ create }: { create: Record<string, unknown> }) => {
      sends.push(create)
      action ??= { ...create, state: 'ready' }
      return action
    },
    updateMany: async ({ where, data }: { where: { state?: string }; data: Record<string, unknown> }) => {
      if (action?.state !== where.state) return { count: 0 }
      action = { ...action, ...data }
      return { count: 1 }
    },
    update: async () => action,
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({
      $queryRaw: async () => [{ id: connection.id }],
      mailboxConnection: { findFirst: async (input: { where: unknown }) => {
        assert.deepEqual(input.where, {
          id: CONNECTION_ID, organizationId: ORGANIZATION_ID, teamId: null, status: 'active',
          ownerUserId: USER_ID, ownershipRevision: 0,
        })
        return { id: connection.id }
      } },
      mailboxSendAction,
    }),
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: {
      findUnique: async () => ({ secretCiphertext: sealSecret('test-secret', 'password', 'mailbox.credential') }),
    },
    mailboxSendAction,
  } as unknown as PrismaClient
  const send = () => sendConnectedMailboxMail(
    prisma, { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }, CONNECTION_ID, {
      body: 'Hello', idempotencyKey: '44444444-4444-4444-8444-444444444444',
      subject: 'Status', to: ['recipient@example.test'],
    }, { encryptionSecret: 'test-secret', sendMailbox },
  )
  return { row: () => action, send, sends }
}

const refusedWith = (code: string) => (error: unknown): boolean =>
  error instanceof ConnectedMailError && error.code === code

test('silence after the message was handed over is delivery_unknown, and the same key never dials again', async () => {
  let dials = 0
  const attempt = smtpAttempt(async () => { dials += 1; throw new Error('connection reset') })
  await assert.rejects(attempt.send, refusedWith('DELIVERY_UNKNOWN'))
  const firstMessageId = attempt.row()?.messageId
  await assert.rejects(attempt.send, refusedWith('DELIVERY_UNKNOWN'))
  assert.equal(attempt.row()?.state, 'delivery_unknown')
  assert.equal(attempt.row()?.failureReason, null, 'nothing is claimed to be known')
  assert.match(String(firstMessageId), /^nessie-[0-9a-f-]+@example\.test$/)
  assert.equal(attempt.sends.length, 2, 'the replay sees the same durable action before refusing')
  assert.equal(attempt.row()?.messageId, firstMessageId)
  assert.equal(dials, 1)
})

test('an email that never left says so with its reason, and the same key may send it', async () => {
  const cases = [
    { error: new MailDialError('refused'), code: 'PROVIDER_FAILED', reason: 'server_unreachable' },
    { error: new SmtpError('The mail server refused the recipient', 550, 'recipient', false,
      { stage: 'rcpt', enhanced: '5.1.1', reply: '550 5.1.1 No such user' }),
      code: 'DELIVERY_REJECTED', reason: 'address_not_found' },
    // The server read the whole message and answered no: that is an answer, not silence.
    { error: new SmtpError('The mail server did not accept the message', 554, 'protocol', true,
      { stage: 'body', enhanced: '5.7.1', reply: '554 5.7.1 Message refused' }),
      code: 'DELIVERY_REJECTED', reason: 'blocked' },
  ]
  for (const { error, code, reason } of cases) {
    let fail = true
    const attempt = smtpAttempt(async () => { if (fail) throw error })
    await assert.rejects(attempt.send, refusedWith(code), reason)
    assert.equal(attempt.row()?.state, 'ready')
    assert.equal(attempt.row()?.failureReason, reason)
    fail = false
    assert.equal((await attempt.send()).status, 'sent')
    assert.equal(attempt.row()?.failureReason, null, 'a new attempt forgets why the last one failed')
  }
})

test('a known sent SMTP action replays before a revoked credential is loaded', async () => {
  let credentialReads = 0
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
    address: 'owner@example.test', imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', username: 'owner@example.test',
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: { findUnique: async () => { credentialReads += 1; return null } },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => ({ ...create, state: 'sent' }),
      updateMany: async () => { throw new Error('a sent replay must not claim the action') },
    },
  } as unknown as PrismaClient
  const result = await sendConnectedMailboxMail(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }, CONNECTION_ID, {
    body: 'Hello', idempotencyKey: '44444444-4444-4444-8444-444444444444',
    subject: 'Status', to: ['recipient@example.test'],
  }, { encryptionSecret: 'test-secret' })
  assert.equal(result.status, 'sent')
  assert.equal(credentialReads, 0)
})

test('a live SMTP replay reports dispatching without a second dial or terminal transition', async () => {
  let credentialReads = 0
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
    address: 'owner@example.test', imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', username: 'owner@example.test',
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: { findUnique: async () => { credentialReads += 1; return null } },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => ({ ...create, state: 'dispatching' }),
      updateMany: async () => { throw new Error('a live replay must not settle the action') },
    },
  } as unknown as PrismaClient
  const result = await sendConnectedMailboxMail(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }, CONNECTION_ID, {
    body: 'Hello', idempotencyKey: '44444444-4444-4444-8444-444444444444',
    subject: 'Status', to: ['recipient@example.test'],
  }, { encryptionSecret: 'test-secret', sendMailbox: async () => { throw new Error('must not dial') } })
  assert.equal(result.status, 'dispatching')
  assert.equal(credentialReads, 0)
})

test('an SMTP action cannot be replayed by a different owner', async () => {
  let credentialReads = 0
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: null, status: 'active',
    address: 'support@example.test', imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', username: 'support@example.test',
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: { findUnique: async () => { credentialReads += 1; return null } },
    mailboxSendAction: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => ({
        ...create, ownerUserId: OTHER_USER_ID, state: 'sent',
      }),
      updateMany: async () => { throw new Error('a foreign action must not be claimed') },
    },
  } as unknown as PrismaClient
  await assert.rejects(
    () => sendConnectedMailboxMail(prisma, {
      organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
    }, CONNECTION_ID, {
      body: 'Hello', idempotencyKey: '44444444-4444-4444-8444-444444444444',
      subject: 'Status', to: ['recipient@example.test'],
    }, { encryptionSecret: 'test-secret' }),
    (error: unknown) => error instanceof ConnectedMailError && error.code === 'NOT_FOUND',
  )
  assert.equal(credentialReads, 0)
})

test('an invalid SMTP recipient is refused before credentials or a transport dial', async () => {
  let credentialReads = 0
  let sends = 0
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
    address: 'owner@example.test', imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', username: 'owner@example.test',
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    commsEndpoint: { findUnique: async () => null },
    mailboxConnectionCredential: { findUnique: async () => { credentialReads += 1; return null } },
    mailboxSendAction: { upsert: async () => { throw new Error('an invalid recipient creates no action') } },
  } as unknown as PrismaClient
  await assert.rejects(() => sendConnectedMailboxMail(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }, CONNECTION_ID, {
    body: 'Hello', idempotencyKey: '44444444-4444-4444-8444-444444444444', subject: 'Status',
    to: ['Recipient <recipient@example.test>'],
  }, { encryptionSecret: 'test-secret', sendMailbox: async () => { sends += 1 } }),
  (error: unknown) => error instanceof ConnectedMailError && error.code === 'INVALID_RECIPIENT')
  assert.equal(credentialReads, 0)
  assert.equal(sends, 0)
})

test('a stale SMTP dispatch becomes terminal delivery_unknown', async () => {
  const updates: unknown[] = []
  const prisma = {
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(prisma),
    mailboxSendAction: {
      findMany: async () => [{
        clientRequestId: '55555555-5555-4555-8555-555555555555',
        connectionId: CONNECTION_ID, id: '44444444-4444-4444-8444-444444444444',
        organizationId: ORGANIZATION_ID, ownerUserId: USER_ID,
      }],
      updateMany: async (input: unknown) => { updates.push(input); return { count: 1 } },
    },
    // An Outbox email shows its own report, so its sender's bell stays quiet.
    outboxItem: { count: async () => 1 },
  } as unknown as PrismaClient
  const settled = await resolveStaleMailboxSendDispatches(prisma, {
    now: () => new Date('2026-09-04T12:00:00.000Z'),
  })
  assert.equal(settled.length, 1)
  assert.match(JSON.stringify(updates[0]), /delivery_unknown/)
  assert.match(JSON.stringify(updates[0]), /11:58:00.000Z/)
})

test('SMTP action status requires both mailbox entitlement and action ownership', async () => {
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, status: 'active',
  }
  const prisma = {
    mailboxConnection: { findFirst: async () => connection },
    // No signature settings stored: these sends carry none.
    mailboxSignatureSetting: { findUnique: async () => null },
    emailSignatureTemplate: { findUnique: async () => null },
    emailSignatureChoice: { findFirst: async () => null },
    mailboxSendAction: { findFirst: async (input: { where: unknown }) => {
      assert.match(JSON.stringify(input.where), new RegExp(USER_ID))
      return { id: '44444444-4444-4444-8444-444444444444', state: 'delivery_unknown', bounces: [],
        failureReason: null, failureDetail: null, followUpAt: null, followedUpAt: null, sendAfter: null, sentAt: null }
    } },
  } as unknown as PrismaClient
  const { actionId, delivery } = await readMailboxDelivery(prisma, {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID,
  }, CONNECTION_ID, { actionId: '44444444-4444-4444-8444-444444444444' })
  assert.equal(actionId, '44444444-4444-4444-8444-444444444444')
  assert.deepEqual({ state: delivery.state, final: delivery.final }, { state: 'unknown', final: true })
})
