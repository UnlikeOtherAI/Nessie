import assert from 'node:assert/strict'
import test from 'node:test'

import type { ImapPart, ImapSession } from '../src/imap.js'
import {
  MailboxOrganiseError, organiseSelectedMailboxThreads, type MailboxOrganiseInput,
} from '../src/mailbox-organise.js'
import { mailboxThreadToken } from '../src/mailbox-thread-token.js'

const SECRET = 'mail-thread-token-secret'
const ACCOUNT = 'account-1'

const token = (uid: number, root: string, uidValidity = 7, folder = 'INBOX') =>
  mailboxThreadToken({ accountId: ACCOUNT, folder, rootMessageId: root, uid, uidValidity }, SECRET)

const MESSAGES: Record<number, string> = {
  10: 'Message-ID: <a@example.test>\r\n\r\n',
  11: 'Message-ID: <b@example.test>\r\n\r\n',
  12: 'Message-ID: <a2@example.test>\r\nReferences: <a@example.test>\r\n\r\n',
}

const server = (options: {
  capabilities?: string[]; folders?: string[]; deleted?: number[]
} = {}) => {
  const writes: ImapPart[][] = []
  const folders = options.folders ?? [
    '* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\Archive) "/" "Old"', '* LIST (\\Trash) "/" "Koš"',
    '* LIST () "/" "Projects"',
  ]
  const session = {
    selectFolder: async () => ({ messagesVisible: 3, uidNext: 13, uidValidity: 7 }),
    capabilities: async () => new Set(options.capabilities ?? ['MOVE', 'UIDPLUS']),
    searchUids: async (criteria: ImapPart[]) => criteria[0] === 'DELETED' ? options.deleted ?? [10, 12] : [12, 11, 10],
    fetchMessages: async (uids: number[]) => uids.filter((uid) => MESSAGES[uid])
      .map((uid) => ({ uid, raw: Buffer.from(MESSAGES[uid]!), flags: [], bodyStructure: [], internalDate: null })),
    run: async (parts: ImapPart[]) => {
      if (String(parts[0]).startsWith('LIST')) {
        return { text: 'OK', untagged: folders.map((text) => ({ text, literals: [] })) }
      }
      writes.push(parts)
      return { text: 'OK', untagged: [] }
    },
  } as unknown as ImapSession
  return { session, writes }
}

const input = (action: MailboxOrganiseInput['action'], extra: Partial<MailboxOrganiseInput> = {}) => ({
  accountId: ACCOUNT, threadIds: [token(10, 'a@example.test')], action, uidValidity: 7, ...extra,
})

for (const [action, command] of [
  ['mark_read', 'UID STORE 12,10 +FLAGS.SILENT (\\Seen)'],
  ['mark_unread', 'UID STORE 12,10 -FLAGS.SILENT (\\Seen)'],
  ['flag', 'UID STORE 12,10 +FLAGS.SILENT (\\Flagged)'],
  ['unflag', 'UID STORE 12,10 -FLAGS.SILENT (\\Flagged)'],
] as const) test(`${action} stores the flag on every member of the thread only`, async () => {
  const f = server()
  const result = await organiseSelectedMailboxThreads(f.session, input(action), SECRET)
  assert.deepEqual(f.writes, [[command]])
  assert.equal(result.updatedCount, 1)
  assert.equal(result.messageCount, 2)
})

test('several threads are changed in one command', async () => {
  const f = server()
  const threadIds = [token(10, 'a@example.test'), token(11, 'b@example.test')]
  await organiseSelectedMailboxThreads(f.session, input('flag', { threadIds }), SECRET)
  assert.deepEqual(f.writes, [['UID STORE 12,10,11 +FLAGS.SILENT (\\Flagged)']])
})

test('archive, trash and move use UID MOVE with the destination as a literal', async () => {
  for (const [action, targetFolder, destination] of [
    ['archive', undefined, 'Old'], ['trash', undefined, 'Koš'], ['move', 'Projects', 'Projects'],
  ] as const) {
    const f = server()
    await organiseSelectedMailboxThreads(f.session, input(action, { targetFolder }), SECRET)
    assert.deepEqual(f.writes, [['UID MOVE 12,10 ', { literal: destination }]])
  }
})

test('without MOVE a move copies, then expunges only its own UIDs', async () => {
  const f = server({ capabilities: ['UIDPLUS'] })
  await organiseSelectedMailboxThreads(f.session, input('archive'), SECRET)
  assert.deepEqual(f.writes, [
    ['UID COPY 12,10 ', { literal: 'Old' }], ['UID STORE 12,10 +FLAGS.SILENT (\\Deleted)'], ['UID EXPUNGE 12,10'],
  ])
})

test('without UIDPLUS a bare EXPUNGE never destroys other deleted mail', async () => {
  const alone = server({ capabilities: [] })
  await organiseSelectedMailboxThreads(alone.session, input('archive'), SECRET)
  assert.deepEqual(alone.writes.at(-1), ['EXPUNGE'])
  const shared = server({ capabilities: [], deleted: [10, 11, 12] })
  await organiseSelectedMailboxThreads(shared.session, input('archive'), SECRET)
  assert.equal(shared.writes.some((parts) => parts[0] === 'EXPUNGE'), false)
})

test('archive fails clearly without an Archive folder; trash without Trash deletes and says so', async () => {
  const folders = ['* LIST () "/" "INBOX"']
  const archive = server({ folders })
  await assert.rejects(organiseSelectedMailboxThreads(archive.session, input('archive'), SECRET),
    (error: MailboxOrganiseError) => error.code === 'FOLDER_MISSING')
  assert.deepEqual(archive.writes, [])
  const trash = server({ folders })
  const result = await organiseSelectedMailboxThreads(trash.session, input('trash'), SECRET)
  assert.equal(result.deletedWithoutTrash, true)
  assert.deepEqual(trash.writes.at(-1), ['UID EXPUNGE 12,10'])
})

for (const [name, extra, code] of [
  ['the folder UIDVALIDITY differs', { uidValidity: 8 }, 'STALE'],
  ['a token is from an older epoch', { uidValidity: undefined, threadIds: [token(10, 'a@example.test', 6)] }, 'STALE'],
  ['a token is for another folder', { threadIds: [token(10, 'a@example.test', 7, 'Sent')] }, 'THREAD_NOT_FOUND'],
  ['a seed now names other mail', { threadIds: [token(11, 'a@example.test')] }, 'THREAD_NOT_FOUND'],
  ['one of the seeds disappeared',
    { threadIds: [token(10, 'a@example.test'), token(9, 'gone@example.test')] }, 'THREAD_NOT_FOUND'],
  ['the destination is unknown', { action: 'move', targetFolder: 'Nowhere\r\nX' }, 'FOLDER_MISSING'],
  ['move names no destination', { action: 'move' }, 'INVALID'],
  ['labels are asked for', { action: 'labels' }, 'UNSUPPORTED'],
] as const) test(`nothing is written when ${name}`, async () => {
  const f = server()
  await assert.rejects(organiseSelectedMailboxThreads(
    f.session, { ...input('flag'), ...extra } as MailboxOrganiseInput, SECRET,
  ), (error: MailboxOrganiseError) => error.code === code)
  assert.deepEqual(f.writes, [])
})

test('the admission fence wraps the writes and cannot be skipped silently', async () => {
  const denied = server()
  await assert.rejects(organiseSelectedMailboxThreads(denied.session, input('flag'), SECRET, async () => {
    throw new Error('grant revoked')
  }), /grant revoked/)
  assert.deepEqual(denied.writes, [])
  const ignored = server()
  await assert.rejects(organiseSelectedMailboxThreads(ignored.session, input('flag'), SECRET, async () => {}),
    (error: MailboxOrganiseError) => error.code === 'NOT_ADMITTED')
  assert.deepEqual(ignored.writes, [])
})
