import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { sealSecret } from '@nessie/comms-connect'
import {
  generatorSetOf, REMOTE_SEARCH_DEADLINE_MS, searchEntities, type EntitySearchGenerator, type SearchContinuationCodec,
} from '@nessie/retrieval'
import {
  decodeCompositeEntityId, encodeCompositeEntityId, type ConnectedMailThreadSummary, type SearchCoverageEntry,
} from '@nessie/schemas'

import { ConnectedMailError } from '../src/connected-mail-core.js'
import type { listConnectedMailThreads, readConnectedMailConversation } from '../src/connected-mail.js'
import {
  CONNECTED_MAIL_SEARCH_ACCOUNT_MS, createConnectedMailSearchGenerator, type ConnectedMailSearchOptions,
} from '../src/connected-mail-unified.js'

/**
 * Connected mail in the shared search, against injected providers
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, evals ML-F2, ML-U1–U4).
 * The account list is the real one over a stand-in database.
 */

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const GMAIL_ID = '33333333-3333-4333-8333-333333333333'
const WORK_ID = '55555555-5555-4555-8555-555555555555'
const BROKEN_ID = '66666666-6666-4666-8666-666666666666'
const SECRET = 'connected-mail-search-test'
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const VIEWER = { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, userId: USER_ID }

type Mailbox = { id: string; label: string; status?: string }

/** The two tables the account list reads, as the viewer's own accounts. */
const accountsDb = (input: { gmail?: boolean; mailboxes?: Mailbox[] }) => ({
  commsConnection: {
    findMany: async ({ where }: { where: { provider?: string } }) => input.gmail && where.provider === 'google' ? [{
      disabledCapabilities: [], externalUserId: 'ada@gmail.example', grantedScopes: [READ_SCOPE], id: GMAIL_ID,
      status: 'active',
    }] : [],
    findUnique: async () => ({
      credential: { accessTokenCiphertext: sealSecret(SECRET, 'access-token', 'comms.credential'),
        expiresAt: null, refreshTokenCiphertext: null },
      disabledCapabilities: [], externalTenantId: 'tenant', externalUserId: 'ada@gmail.example',
      grantedScopes: [READ_SCOPE], id: GMAIL_ID, organizationId: ORGANIZATION_ID, ownerUserId: USER_ID,
      provider: 'google', status: 'active',
    }),
    updateMany: async () => ({ count: 1 }),
  },
  mailboxConnection: {
    findMany: async () => (input.mailboxes ?? []).map((mailbox) => ({ address: `${mailbox.id}@mail.example`,
      ownerUserId: USER_ID, teamId: null, status: 'active', ...mailbox })),
  },
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  teamMember: { findFirst: async () => ({ teamId: TEAM_ID }) },
  $queryRaw: async () => [],
}) as unknown as PrismaClient

const thread = (id: string, subject: string, snippet: string, minute = 0): ConnectedMailThreadSummary => ({
  id, from: 'Supplier <supplier@example.test>', subject, snippet, unread: minute % 2 === 0,
  receivedAt: new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(), hasAttachments: false, messageCount: 1,
})

/** Never answers; rejects as a cancelled read once its signal fires. */
const slow = (signal: AbortSignal) => new Promise<ConnectedMailThreadSummary[]>((_resolve, reject) => {
  signal.addEventListener('abort', () => reject(new ConnectedMailError('ABORTED')), { once: true })
})

type Answer = (signal: AbortSignal) => Promise<ConnectedMailThreadSummary[]>
const providers = (answers: Record<string, Answer>) => {
  const calls: Array<{ accountId: string; query?: string; folder?: string; pageSize: number; signal: AbortSignal }> = []
  const reads: string[] = []
  const list = (async (_prisma, _actor, input, deps) => {
    const signal = deps.externalMailRead!.signal
    calls.push({ accountId: input.accountId, signal, pageSize: input.pageSize,
      ...(input.query ? { query: input.query } : {}),
      ...(input.folder ? { folder: input.folder } : {}) })
    return { items: await answers[input.accountId]!(signal) }
  }) as typeof listConnectedMailThreads
  const read = (async (_prisma, _actor, input) => {
    reads.push(`${input.accountId}/${input.threadId}`)
    if (input.threadId !== 'pasted') throw new ConnectedMailError('NOT_FOUND')
    return { id: 'pasted', earlierMessagesMayExist: false, messages: [{
      id: 'm1', messageId: null, threadId: 'pasted', from: 'Pia <pia@example.test>', to: [], cc: [],
      subject: 'Thursday invite', receivedAt: '2026-12-02T10:00:00.000Z', body: 'canarybody', bodyFormat: 'text',
      blockedRemoteContent: false, attachments: [],
    }] }
  }) as unknown as typeof readConnectedMailConversation
  return { calls, reads, provider: { list, read } }
}

const codec: SearchContinuationCodec = {
  seal: (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url'),
  open: (token) => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown,
}

const search = (
  db: PrismaClient,
  options: ConnectedMailSearchOptions,
  query: string,
  extra: { remoteDeadlineMs?: number; local?: EntitySearchGenerator } = {},
) => searchEntities({
  viewer: VIEWER,
  request: { query, mode: 'lexical' },
  generators: generatorSetOf(
    createConnectedMailSearchGenerator(db, {}, { encryptionSecret: SECRET }, options),
    ...(extra.local ? [extra.local] : []),
  ),
  embedQuery: async () => null,
  embeddingModel: null,
  continuation: codec,
  ...(extra.remoteDeadlineMs ? { remoteDeadlineMs: extra.remoteDeadlineMs } : {}),
})
const mailCoverage = (coverage: SearchCoverageEntry[]) => coverage.find((entry) => entry.kind === 'mail_thread')

test('each account has its share of the deadline, below the shared search\'s own', () => {
  assert.ok(CONNECTED_MAIL_SEARCH_ACCOUNT_MS < REMOTE_SEARCH_DEADLINE_MS)
})

test('a slow mailbox is named as timed out while the fast one answers, and nothing waits past its share',
  async () => {
    const { calls, provider } = providers({
      [GMAIL_ID]: async () => [thread('g1', 'Delivery promise', 'The supplier promised delivery by Tuesday', 3),
        thread('g2', 'Re: delivery', 'Confirmed for Tuesday', 2)],
      [WORK_ID]: slow,
    })
    const local: EntitySearchGenerator = { kind: 'ticket', authority: 'local', usesQueryVector: false,
      search: async () => ({ state: 'searched', hits: [] }) }
    const started = Date.now()
    const result = await search(accountsDb({ gmail: true, mailboxes: [{ id: WORK_ID, label: 'Ada work' }] }),
      { accountDeadlineMs: 150, provider }, 'delivery promise', { remoteDeadlineMs: 2_000, local })
    const elapsed = Date.now() - started
    assert.ok(elapsed < 1_000, `the search took ${elapsed} ms`)
    assert.deepEqual(mailCoverage(result.coverage), {
      kind: 'mail_thread', state: 'partial', reason: 'some_sources', more: false,
      sources: [{ label: 'ada@gmail.example', state: 'searched' }, { label: 'Ada work', state: 'timed_out' }],
    })
    assert.deepEqual(result.coverage.find((entry) => entry.kind === 'ticket'),
      { kind: 'ticket', state: 'searched', more: false })
    assert.deepEqual(result.hits.map((hit) => decodeCompositeEntityId('mail_thread', hit.card.ref.id)),
      [['gmail', GMAIL_ID, 'g1'], ['gmail', GMAIL_ID, 'g2']])
    const card = result.hits[0]!.card
    assert.equal(card.destination, `/channels/inbox/mail/gmail/${GMAIL_ID}/threads/g1`)
    assert.equal(card.context, 'Supplier <supplier@example.test> · ada@gmail.example')
    assert.deepEqual(result.hits[0]!.passage,
      { text: 'The supplier promised delivery by Tuesday', field: 'body', label: null })
    // One provider call per account, words only, no folder, and the slow one was told to stop.
    assert.deepEqual(calls.map(({ accountId, query, folder }) => ({ accountId, query, folder })), [
      { accountId: GMAIL_ID, query: 'delivery promise', folder: undefined },
      { accountId: WORK_ID, query: 'delivery promise', folder: undefined },
    ])
    assert.equal(calls.find((call) => call.accountId === WORK_ID)?.signal.aborted, true)
  })

test('a failing account is unavailable and a signed-out one is never asked, beside the account that answers',
  async () => {
    const { calls, provider } = providers({
      [GMAIL_ID]: async () => { throw new ConnectedMailError('PROVIDER_FAILED') },
      [WORK_ID]: async () => [thread('w1', 'Delivery', 'Due Tuesday')],
    })
    const result = await search(accountsDb({ gmail: true, mailboxes: [{ id: WORK_ID, label: 'Ada work' },
      { id: BROKEN_ID, label: 'Old shop', status: 'needs_reauthorization' }] }), { provider }, 'delivery')
    assert.deepEqual(mailCoverage(result.coverage), {
      kind: 'mail_thread', state: 'partial', reason: 'some_sources', more: false, sources: [
        { label: 'ada@gmail.example', state: 'unavailable' }, { label: 'Ada work', state: 'searched' },
        { label: 'Old shop', state: 'unavailable' },
      ],
    })
    assert.deepEqual(result.hits.map((hit) => hit.card.title), ['Delivery'])
    assert.deepEqual(calls.map((call) => call.accountId), [GMAIL_ID, WORK_ID])
  })

test('no account connected is not connected, and every account searched with nothing found is searched', async () => {
  const none = await search(accountsDb({}), {}, 'delivery')
  assert.deepEqual(mailCoverage(none.coverage), { kind: 'mail_thread', state: 'not_connected' })
  const { provider } = providers({ [GMAIL_ID]: async () => [], [WORK_ID]: async () => [] })
  const empty = await search(accountsDb({ gmail: true, mailboxes: [{ id: WORK_ID, label: 'Ada work' }] }),
    { provider }, 'Prague lease')
  assert.deepEqual(mailCoverage(empty.coverage), { kind: 'mail_thread', state: 'searched', more: false,
    sources: [{ label: 'ada@gmail.example', state: 'searched' }, { label: 'Ada work', state: 'searched' }] })
  assert.deepEqual(empty.hits, [])
})

test('accounts interleave by their own order, and a provider page is never stretched past what was asked',
  async () => {
    const { calls, provider } = providers({
      [GMAIL_ID]: async () => [thread('g1', 'A', 'a'), thread('g2', 'B', 'b'), thread('g3', 'C', 'c')],
      [WORK_ID]: async () => [thread('w1', 'D', 'd'), thread('w2', 'E', 'e')],
    })
    const result = await search(accountsDb({ gmail: true, mailboxes: [{ id: WORK_ID, label: 'Ada work' }] }),
      { provider }, 'invoice')
    assert.deepEqual(result.hits.map((hit) => hit.card.title), ['A', 'D', 'B', 'E', 'C'])
    // Eight a kind and one more to know whether there are more: one provider page of nine per account.
    assert.deepEqual(calls.map((call) => call.pageSize), [9, 9])
  })

test('a non-English, misspelled or operator-laden query reaches each provider as its words only', async () => {
  const { calls, provider } = providers({ [WORK_ID]: async () => [thread('w1', 'Dodávka', 'Dodání v úterý')] })
  const db = accountsDb({ mailboxes: [{ id: WORK_ID, label: 'Ada work' }] })
  const czech = await search(db, { provider }, 'dodání v úterý')
  assert.deepEqual(czech.hits.map((hit) => hit.card.title), ['Dodávka'])
  await search(db, { provider }, 'delivry promis')
  await search(db, { provider }, 'from:ceo@example.test OR "budget" -label:x')
  assert.deepEqual(calls.map((call) => call.query),
    ['dodání v úterý', 'delivry promis', 'from ceo example test or budget label x'])
})

test('a pasted thread reference is read first in the account it names, and another account\'s answers as missing',
  async () => {
    const { calls, reads, provider } = providers({ [WORK_ID]: async () => [thread('w1', 'Delivery', 'Due')] })
    const db = accountsDb({ mailboxes: [{ id: WORK_ID, label: 'Ada work' }] })
    const ref = (accountId: string, threadId: string) =>
      `mail_thread:${encodeCompositeEntityId('mail_thread', ['mailbox', accountId, threadId])}`
    const found = await search(db, { provider }, `${ref(WORK_ID, 'pasted')} delivery`)
    assert.deepEqual(found.hits.map((hit) => [hit.card.title, hit.exact, hit.passage]),
      [['Thursday invite', true, null], ['Delivery', false, { text: 'Due', field: 'body', label: null }]])
    assert.ok(!JSON.stringify(found).includes('canarybody'))
    const missing = await search(db, { provider }, ref(WORK_ID, 'gone'))
    const foreign = await search(db, { provider }, ref(BROKEN_ID, 'pasted'))
    assert.deepEqual(foreign.hits, missing.hits)
    assert.deepEqual(mailCoverage(foreign.coverage), mailCoverage(missing.coverage))
    // A reference alone is no search: no provider query, and nothing read outside the viewer's accounts.
    assert.deepEqual(reads, [`${WORK_ID}/pasted`, `${WORK_ID}/gone`])
    assert.deepEqual(calls.map((call) => call.accountId), [WORK_ID])
  })

test('restricted mail never becomes a snippet: the Gmail search drops drafts, spam and bin before one forms',
  async () => {
    const message = (id: string, labelIds: string[], snippet: string, at: number) => ({ id, labelIds,
      internalDate: String(Date.UTC(2026, 11, 1, 9, at)), snippet,
      payload: { headers: [{ name: 'From', value: 'Supplier <supplier@example.test>' },
        { name: 'Subject', value: 'Delivery' }] } })
    const seen: string[] = []
    const fetchImpl = async (url: string) => {
      seen.push(url)
      const body = url.includes('/threads?')
        ? { threads: [{ id: 't1', snippet: 'canarylisted' }] }
        : { messages: [message('m1', ['INBOX'], 'Promised delivery by Tuesday', 1),
          message('m2', ['DRAFT'], 'canarydraft we cannot deliver', 2),
          message('m3', ['SPAM'], 'canaryspam cheap delivery', 3)] }
      return { json: async () => body, ok: true, status: 200, text: async () => JSON.stringify(body) }
    }
    const result = await searchEntities({
      viewer: VIEWER, request: { query: 'delivery', mode: 'lexical' },
      generators: generatorSetOf(createConnectedMailSearchGenerator(accountsDb({ gmail: true }), {},
        { encryptionSecret: SECRET, fetchImpl: fetchImpl as never })),
      embedQuery: async () => null, embeddingModel: null, continuation: codec,
    })
    assert.equal(result.hits.length, 1)
    assert.deepEqual(result.hits[0]!.passage, { text: 'Promised delivery by Tuesday', field: 'body', label: null })
    assert.ok(!/canary/.test(JSON.stringify(result)))
    assert.match(new URL(seen[0]!).searchParams.get('q') ?? '', /-in:draft -in:spam -in:trash/)
  })
