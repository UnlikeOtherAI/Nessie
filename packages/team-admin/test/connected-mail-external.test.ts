import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { ImapSession, MailReadAbortedError } from '@nessie/agent-mail'

import {
  ConnectedMailError,
  listConnectedMailThreads,
  parseMailSearchDay,
  readConnectedMailConversation,
} from '../src/connected-mail.js'

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const CONNECTION_ID = '33333333-3333-4333-8333-333333333333'
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const SECRET = 'test-secret'
const ACTOR = { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }

const code = (expected: string) => (error: unknown) =>
  error instanceof ConnectedMailError && error.code === expected

/** Any database touch fails the test: these refusals happen before authority is read. */
const untouchable = new Proxy({}, { get: (_target, property) => {
  if (property === 'then') return undefined
  throw new Error(`unexpected database access: ${String(property)}`)
} }) as PrismaClient

const gmailPrisma = (updates: unknown[] = []) => ({
  commsConnection: {
    findMany: async () => [{
      disabledCapabilities: [], grantedScopes: [READ_SCOPE], id: CONNECTION_ID, status: 'active',
    }],
    findUnique: async () => ({
      credential: {
        accessTokenCiphertext: sealSecret(SECRET, 'access-token', 'comms.credential'),
        expiresAt: null, refreshTokenCiphertext: null,
      },
      disabledCapabilities: [], externalTenantId: 'tenant', externalUserId: 'person@example.test',
      grantedScopes: [READ_SCOPE], id: CONNECTION_ID, organizationId: ORGANIZATION_ID,
      ownerUserId: USER_ID, provider: 'google', status: 'active',
    }),
    updateMany: async (args: unknown) => { updates.push(args); return { count: 1 } },
  },
  $queryRaw: async () => [],
}) as unknown as PrismaClient

const external = (signal = new AbortController().signal) => ({
  encryptionSecret: SECRET, externalMailRead: { signal },
})

test('search days are real calendar days at UTC midnight', () => {
  assert.equal(parseMailSearchDay('2026-11-01')?.toISOString(), '2026-11-01T00:00:00.000Z')
  assert.equal(parseMailSearchDay(undefined), undefined)
  for (const value of ['2026-02-30', '2026-1-01', '01-11-2026', '2026-11-01T00:00:00Z', '']) {
    assert.throws(() => parseMailSearchDay(value), code('UNSUPPORTED_FILTER'), value)
  }
})

test('an external read never combines with a shared-channel policy, and a cancelled one reads nothing', async () => {
  const input = { accountId: CONNECTION_ID, pageSize: 10, source: 'gmail' as const }
  await assert.rejects(listConnectedMailThreads(untouchable, ACTOR, input,
    { ...external(), sharedGmailHistory: true }), code('NOT_FOUND'))
  await assert.rejects(readConnectedMailConversation(untouchable, ACTOR,
    { accountId: CONNECTION_ID, source: 'mailbox', threadId: 'thread' },
    { ...external(), authorizeSharedMailboxRead: async () => true }), code('NOT_FOUND'))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(listConnectedMailThreads(untouchable, ACTOR, input, external(controller.signal)),
    code('ABORTED'))
})

test('an external Gmail read refuses a folder and an inexpressible filter before provider I/O', async () => {
  const fetchImpl = async () => { throw new Error('Gmail must not be called') }
  await assert.rejects(listConnectedMailThreads(untouchable, ACTOR,
    { accountId: CONNECTION_ID, folder: 'INBOX', pageSize: 10, source: 'gmail' },
    { ...external(), fetchImpl }), code('UNSUPPORTED_FILTER'))
  await assert.rejects(readConnectedMailConversation(untouchable, ACTOR,
    { accountId: CONNECTION_ID, folder: 'INBOX', source: 'gmail', threadId: 'thread' },
    { ...external(), fetchImpl }), code('UNSUPPORTED_FILTER'))
  await assert.rejects(listConnectedMailThreads(gmailPrisma(), ACTOR,
    { accountId: CONNECTION_ID, from: 'a" OR in:draft "', pageSize: 10, source: 'gmail' },
    { ...external(), fetchImpl }), code('UNSUPPORTED_FILTER'))
})

test('an external Gmail search carries its filters, corpus and signal to Google', async () => {
  const controller = new AbortController()
  const seen: Array<{ url: string; signal?: AbortSignal }> = []
  const fetchImpl = async (url: string, init?: { signal?: AbortSignal }) => {
    seen.push({ url, ...(init?.signal ? { signal: init.signal } : {}) })
    return { json: async () => ({ threads: [] }), ok: true, status: 200, text: async () => '{"threads":[]}' }
  }
  const page = await listConnectedMailThreads(gmailPrisma(), ACTOR, {
    accountId: CONNECTION_ID, pageSize: 10, query: 'revised quote', from: 'Jane', subject: 'Quote',
    since: '2026-11-01', source: 'gmail',
  }, { ...external(controller.signal), fetchImpl })
  assert.deepEqual(page.items, [])
  assert.equal(new URL(seen[0]!.url).searchParams.get('q'),
    '(revised quote) from:"Jane" subject:"Quote" after:1793491200 -in:draft -in:spam -in:trash')
  assert.equal(seen[0]?.signal, controller.signal)
})

test('a cancelled Gmail request is reported as cancelled and never as a credential failure', async () => {
  const updates: unknown[] = []
  const controller = new AbortController()
  const fetchImpl = async (_url: string, init?: { signal?: AbortSignal }) => {
    controller.abort()
    throw init?.signal?.reason ?? new Error('aborted')
  }
  await assert.rejects(readConnectedMailConversation(gmailPrisma(updates), ACTOR,
    { accountId: CONNECTION_ID, source: 'gmail', threadId: 'thread' },
    { ...external(controller.signal), fetchImpl }), code('ABORTED'))
  assert.deepEqual(updates, [])
})

test('an external IMAP read opens read-only and a cancelled login never needs reauthorization', async (t) => {
  const updates: unknown[] = []
  const connection = {
    id: CONNECTION_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID, teamId: null, status: 'active',
    ownershipRevision: 0, address: 'owner@example.test', imapHost: 'imap.example.test', imapPort: 993,
    imapSecurity: 'tls', smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls',
    username: 'owner@example.test',
  }
  const prisma = {
    mailboxConnection: {
      findFirst: async () => connection,
      updateMany: async (args: unknown) => { updates.push(args); return { count: 1 } },
    },
    mailboxConnectionCredential: { findUnique: async () => ({
      secretCiphertext: sealSecret(SECRET, 'password', AT_REST_SECRET_PURPOSE.mailboxCredential),
    }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient
  const controller = new AbortController()
  const opened: Array<{ readOnlyFolders?: boolean; signal?: AbortSignal }> = []
  t.mock.method(ImapSession, 'open', async (_endpoint: unknown, _credentials: unknown,
    options: { readOnlyFolders?: boolean; signal?: AbortSignal }) => {
    opened.push(options)
    controller.abort()
    throw new MailReadAbortedError()
  })
  await assert.rejects(listConnectedMailThreads(prisma, ACTOR, {
    accountId: CONNECTION_ID, pageSize: 10, source: 'mailbox', from: 'buyer@', since: '2026-11-01',
  }, { ...external(controller.signal), threadTokenSecret: 'thread-secret' }), code('ABORTED'))
  assert.equal(opened[0]?.readOnlyFolders, true)
  assert.equal(opened[0]?.signal, controller.signal)
  assert.deepEqual(updates, [], 'the connection stays active')
})
