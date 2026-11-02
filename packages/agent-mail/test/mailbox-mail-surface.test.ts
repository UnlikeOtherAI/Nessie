import assert from 'node:assert/strict'
import test from 'node:test'

import { mailboxThreadToken } from '../src/mailbox-client.js'
import { parseMailboxThreadToken } from '../src/mailbox-thread-token.js'
import {
  mailboxHeaderWindow,
  boundedThreadDetailUids,
  discoverRelatedThreadUids,
  nativeThreadHeaderUids,
  nativeThreadSeedUids,
  validateMailboxThreadMembers,
} from '../src/mailbox-mail-surface.js'
import { uidWindowEndingAt, withinUidWindow } from '../src/imap-uid-window.js'
import { parseThreadReferenceSets, type ImapPart, type ImapSession } from '../src/imap.js'
import { imapAttachmentParts, parseImapBodyStructure } from '../src/imap-bodystructure.js'

const ACCOUNT_ID = 'account-1'
const FOLDER = 'INBOX'
const SECRET = 'mail-thread-token-secret'

const token = (input: Omit<Parameters<typeof mailboxThreadToken>[0], 'accountId' | 'folder'>): string =>
  mailboxThreadToken({ ...input, accountId: ACCOUNT_ID, folder: FOLDER }, SECRET)

const parse = (value: string) => parseMailboxThreadToken(value, {
  accountId: ACCOUNT_ID, folder: FOLDER, secret: SECRET,
})

const relatedHeaders = async (uids: number[]) => uids.map((uid) => ({
  uid, flags: [], bodyStructure: [], internalDate: null,
  raw: Buffer.from(`Message-ID: <${uid}@example.test>\r\nReferences: <root@example.test>\r\n\r\n`),
}))

test('signed IMAP thread tokens bind their account, folder, UIDVALIDITY, root, and stable seed', () => {
  const value = token({
    rootMessageId: 'root@example.test', uid: 11, uidValidity: 10,
  })
  assert.deepEqual(parse(value), {
    accountId: ACCOUNT_ID, folder: FOLDER,
    rootDigest: parse(value)?.rootDigest, seedUid: 11, uidValidity: 10,
  })
  assert.equal(parseMailboxThreadToken(value, {
    accountId: 'another-account', folder: FOLDER, secret: SECRET,
  }), null)
})

test('IMAP thread tokens stay under the public parameter limit without group membership', () => {
  const value = token({
    rootMessageId: 'root@example.test', uid: 4_294_967_295, uidValidity: 4_294_967_295,
  })
  assert.ok(value.length <= 500, value)
})

test('IMAP thread tokens reject tampering and unthreaded roots do not collide', () => {
  const first = token({ rootMessageId: null, uid: 8, uidValidity: 10 })
  const second = token({ rootMessageId: null, uid: 9, uidValidity: 10 })
  assert.notEqual(first, second)
  const tampered = `${first.slice(0, -1)}${first.endsWith('A') ? 'B' : 'A'}`
  assert.equal(parse(tampered), null)
})

test('a thread token authenticates the re-derived group and excludes unrelated mailbox UIDs', () => {
  const parsed = parse(token({
    rootMessageId: 'root@example.test', uid: 7, uidValidity: 10,
  }))
  assert.ok(parsed)
  const members = validateMailboxThreadMembers(parsed, [
    {
      date: null, from: null, fromName: null, hasAttachments: false, inReplyTo: null,
      messageId: 'root@example.test', references: [], snippet: '', subject: 'Root', to: [], uid: 7, unread: false,
    },
    {
      date: null, from: null, fromName: null, hasAttachments: false, inReplyTo: 'root@example.test',
      messageId: 'reply@example.test', references: ['root@example.test'], snippet: '', subject: 'Reply', to: [], uid: 8, unread: false,
    },
    {
      date: null, from: null, fromName: null, hasAttachments: false, inReplyTo: null,
      messageId: 'unrelated@example.test', references: [], snippet: '', subject: 'Other', to: [], uid: 99, unread: false,
    },
  ], SECRET)
  assert.deepEqual(members?.map((member) => member.uid), [8, 7])
})

test('thread-token validation refuses a missing seed group', () => {
  const parsed = parse(token({
    rootMessageId: 'root@example.test', uid: 8, uidValidity: 10,
  }))
  assert.ok(parsed)
  assert.equal(validateMailboxThreadMembers(parsed, [], SECRET), null)
})

test('a logical thread keeps its public id after a new reply arrives', () => {
  const beforeReply = token({ rootMessageId: 'root@example.test', uid: 7, uidValidity: 10 })
  const parsed = parse(beforeReply)
  assert.ok(parsed)
  const root = {
    date: null, from: null, fromName: null, hasAttachments: false, inReplyTo: null,
    messageId: 'root@example.test', references: [], snippet: '', subject: 'Root', to: [], uid: 7, unread: false,
  }
  const reply = {
    ...root, inReplyTo: 'root@example.test', messageId: 'reply@example.test',
    references: ['root@example.test'], subject: 'Reply', uid: 8,
  }
  assert.deepEqual(validateMailboxThreadMembers(parsed, [root], SECRET)?.map((member) => member.uid), [7])
  assert.deepEqual(validateMailboxThreadMembers(parsed, [root, reply], SECRET)?.map((member) => member.uid), [8, 7])
  assert.equal(beforeReply, token({ rootMessageId: 'root@example.test', uid: 7, uidValidity: 10 }))
})

test('THREAD=REFERENCES parser emits only flattened top-level groups', () => {
  assert.deepEqual(parseThreadReferenceSets('* THREAD (1 2 (3 4))(5 (6))'), [[1, 2, 3, 4], [5, 6]])
})

test('fallback paging advances to a bounded older UID header window', () => {
  const uids = Array.from({ length: 101 }, (_, index) => 101 - index)
  assert.deepEqual(mailboxHeaderWindow(uids, 100), [1])
})

test('thread discovery scopes every broad IMAP criteria to one UID window', () => {
  const window = uidWindowEndingAt(1_000)
  assert.deepEqual(window, { lower: 901, upper: 1_000 })
  assert.deepEqual(withinUidWindow(['ALL'], window!), ['UID 901:1000'])
  assert.deepEqual(withinUidWindow(['UNSEEN', ' TEXT ', { literal: 'invoice' }], window!), [
    'UID 901:1000', ' ', 'UNSEEN', ' TEXT ', { literal: 'invoice' },
  ])
})

test('a signed visible reply seed authenticates through its structural root', () => {
  const parsed = parse(token({ rootMessageId: 'root@example.test', uid: 8, uidValidity: 10 }))
  assert.ok(parsed)
  const reply = {
    date: null, from: null, fromName: null, hasAttachments: false,
    inReplyTo: 'root@example.test', messageId: 'reply@example.test',
    references: ['root@example.test'], snippet: '', subject: 'Reply', to: [], uid: 8, unread: false,
  }
  const newerReply = { ...reply, messageId: 'newer@example.test', uid: 9 }
  const members = validateMailboxThreadMembers(parsed, [reply, newerReply], SECRET)
  assert.deepEqual(members?.map((member) => member.uid), [9, 8])
})

test('related-thread discovery caps a huge mailbox without an unbounded search response', async () => {
  const requests: ImapPart[][] = []
  const session = {
    searchUids: async (criteria: ImapPart[]) => {
      requests.push(criteria)
      const upper = Number(String(criteria[0]).split(':').at(-1))
      return Array.from({ length: 100 }, (_, index) => upper - index)
    },
    fetchMessages: relatedHeaders,
  } as unknown as ImapSession
  const discovered = await discoverRelatedThreadUids(session, 'root@example.test', 1_000_001)
  assert.equal(discovered.capped, true)
  assert.equal(discovered.uids.length, 500)
  assert.equal(requests.length, 5)
  assert.equal(requests[0]?.[0], 'UID 999901:1000000')
  assert.ok(requests.every((criteria) => !criteria.includes('ALL')))
})

test('related-thread discovery includes an older root when the signed seed is its reply', async () => {
  const requests: ImapPart[][] = []
  const session = {
    searchUids: async (criteria: ImapPart[]) => {
      requests.push(criteria)
      return requests.length === 1 ? [900, 899] : []
    },
    fetchMessages: async (uids: number[]) => uids.map((uid) => ({
      uid, flags: [], bodyStructure: [], internalDate: null,
      raw: Buffer.from(uid === 899 ? 'Message-ID: <root@example.test>\r\n\r\n'
        : 'Message-ID: <reply@example.test>\r\nIn-Reply-To: <root@example.test>\r\n\r\n'),
    })),
  } as unknown as ImapSession
  const discovered = await discoverRelatedThreadUids(session, 'root@example.test', 901)

  assert.deepEqual(discovered, { capped: false, uids: [900, 899] })
  assert.deepEqual(requests[0], ['UID 801:900'])
})

test('unrelated discovery stops after 2,000 headers and filters malformed provider UID results', async () => {
  let searches = 0
  let fetched = 0
  const session = {
    searchUids: async (criteria: ImapPart[]) => {
      searches += 1
      const upper = Number(String(criteria[0]).split(':').at(-1))
      return [0, upper + 1, ...Array.from({ length: 100 }, (_, index) => upper - index), upper]
    },
    fetchMessages: async (uids: number[]) => {
      assert.ok(uids.length <= 20)
      assert.equal(new Set(uids).size, uids.length)
      fetched += uids.length
      return uids.map((uid) => ({ uid, flags: [], bodyStructure: [], internalDate: null,
        raw: Buffer.from(`Message-ID: <${uid}@example.test>\r\nSubject: root@example.test\r\n\r\n`) }))
    },
  } as unknown as ImapSession
  assert.deepEqual(await discoverRelatedThreadUids(session, 'root@example.test', 1_000_001),
    { capped: true, uids: [] })
  assert.equal(searches, 20)
  assert.equal(fetched, 2_000)
})

test('discovery caps a partial final window at exactly 500 newest matching UIDs', async () => {
  let searches = 0
  const session = {
    searchUids: async (criteria: ImapPart[]) => {
      searches += 1
      const upper = Number(String(criteria[0]).split(':').at(-1))
      return Array.from({ length: 100 }, (_, index) => upper - 99 + index)
    },
    fetchMessages: async (uids: number[]) => (await relatedHeaders(uids)).reverse().map((header) =>
      header.uid === 101 ? { ...header, raw: Buffer.from('Message-ID: <foreign@example.test>\r\n\r\n') } : header),
  } as unknown as ImapSession
  const discovered = await discoverRelatedThreadUids(session, 'root@example.test', 601)
  assert.equal(searches, 6, '499 matches precede the final 100-header window')
  assert.equal(discovered.uids.length, 500)
  assert.equal(discovered.uids[0], 600)
  assert.equal(discovered.uids.at(-1), 100, 'partial discovery selects the newest member first')
  assert.equal(discovered.capped, true, 'cutting the final physical window still discloses omitted mail')
})

test('native THREAD paging reserves one newest header for every group', () => {
  const groups = Array.from({ length: 100 }, (_, index) => [index * 2 + 1, index * 2 + 2])
  const uids = nativeThreadHeaderUids(groups)
  assert.equal(uids.length, 100)
  assert.deepEqual(uids, groups.map((group) => group[1]))
})

test('100 native groups retain their complete bounded detail independently of summary headers', () => {
  const groups = Array.from({ length: 100 }, (_, index) => [index * 2 + 1, index * 2 + 2])
  assert.deepEqual(nativeThreadSeedUids(groups), groups.map((group) => group[0]))
  assert.equal(nativeThreadHeaderUids(groups).length, 100)
  assert.deepEqual(boundedThreadDetailUids(groups[42] ?? [], groups[42]?.[0] ?? 0), [86, 85])
})

test('list attachment markers use BODYSTRUCTURE metadata, not attachment payloads', () => {
  const parts = parseImapBodyStructure(
    '* 1 FETCH (UID 1 BODYSTRUCTURE (("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 4 1 NIL NIL NIL)("APPLICATION" "ZIP" ("NAME" "archive.zip") NIL NIL "BASE64" 50000000 NIL ("ATTACHMENT" ("FILENAME" "archive.zip")) NIL NIL) "MIXED"))',
  )
  assert.equal(parts.length, 2)
  assert.deepEqual(imapAttachmentParts(parts), [{
    bytes: 50_000_000, charset: null, contentType: 'application/zip', encoding: 'BASE64',
    filename: 'archive.zip', section: '2', textKind: null,
  }])
})

test('a top-level text message uses the RFC 3501 TEXT section', () => {
  assert.deepEqual(parseImapBodyStructure(
    '* 1 FETCH (UID 1 BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 4 1 NIL NIL NIL))',
  ).map((part) => part.section), ['TEXT'])
})

test('BODYSTRUCTURE rejects excessive nesting and part counts', () => {
  const leaf = '("TEXT" "PLAIN" NIL NIL NIL "7BIT" 1 1 NIL NIL NIL)'
  const nested = Array.from({ length: 33 }).reduce((value) => `(${value} "MIXED")`, leaf)
  const many = `(${Array.from({ length: 101 }, () => leaf).join(' ')} "MIXED")`
  assert.deepEqual(parseImapBodyStructure(`* 1 FETCH (UID 1 BODYSTRUCTURE ${nested})`), [])
  assert.deepEqual(parseImapBodyStructure(`* 1 FETCH (UID 1 BODYSTRUCTURE ${many})`), [])
})


test('related discovery rejects out-of-window provider UIDs and stops at the exact arrival allocation', async () => {
  const requests: ImapPart[][] = []
  const session = { fetchMessages: relatedHeaders, searchUids: async (criteria: ImapPart[]) => {
    requests.push(criteria)
    return [0, 501, 599, 600, 601, 900]
  } } as unknown as ImapSession
  assert.deepEqual(await discoverRelatedThreadUids(session, 'root@example.test', 1001,
    { uidFrom: 550, uidUntil: 601, uidValidity: 7 }), { capped: false, uids: [600, 599] })
  assert.equal(requests.length, 1)
  assert.equal(requests[0]?.[0], 'UID 550:600')
})
