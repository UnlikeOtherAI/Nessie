import assert from 'node:assert/strict'
import test from 'node:test'
import { ImapSession } from '../src/imap.js'
import { listMailboxMailThreads, readMailboxMailConversation } from '../src/mailbox-mail-surface.js'
import { mailboxMailWindow, mailboxMailCursor } from '../src/mailbox-mail-window.js'
import type { MailboxEndpoints } from '../src/mailbox-client.js'

const range = { uidFrom: 210, uidUntil: 315, uidValidity: 7 }
const folder = 'Projects/Podpora'

test('arrival cursors bind the folder and UID allocation and cannot escape into old history', () => {
  const first = mailboxMailWindow({ folder, uidNext: 400, uidValidity: 7, uidRange: range })
  assert.deepEqual(first.window, { lower: 215, upper: 314 })
  const cursor = mailboxMailCursor({ folder, offset: 0, windowUpper: 214, uidValidity: 7, uidRange: range })
  assert.deepEqual(mailboxMailWindow({ folder, cursor, uidNext: 400, uidValidity: 7, uidRange: range }).window,
    { lower: 210, upper: 214 })
  for (const changed of [{ folder: 'INBOX' }, { uidRange: { ...range, uidFrom: 1 } },
    { uidValidity: 8 }, { uidRange: undefined }]) {
    assert.throws(() => mailboxMailWindow({ folder, cursor, uidNext: 400, uidValidity: 7,
      uidRange: range, ...changed }), /folder changed/)
  }
})

test('a folder arrival page and body read use only its allocated UIDs and stop at its lower bound', async (t) => {
  const commands: string[] = []
  const session = {
    close: () => undefined,
    selectFolder: async (selected: string) => {
      assert.equal(selected, folder)
      return { uidNext: 400, uidValidity: 7 }
    },
    searchUids: async (criteria: unknown[]) => {
      commands.push(String(criteria[0]))
      return [209, 210, 212, 315] // Even a bad provider response cannot broaden the body read.
    },
    fetchMessages: async (uids: number[]) => uids.map((uid) => ({ uid, flags: [],
      raw: Buffer.from(`From: customer@example.test\r\nMessage-ID: <${uid}@example.test>\r\nSubject: Dotaz\r\n\r\n`),
      internalDate: '2026-10-13T09:00:00Z', bodyStructure: [{ section: '1', contentType: 'text/plain',
        textKind: 'plain', charset: 'utf-8', encoding: '7bit', bytes: 20 }] })),
    fetchBodySection: async (uid: number) => {
      assert.ok(uid >= range.uidFrom && uid < range.uidUntil)
      return Buffer.from('potřebuju pomoct pls')
    },
  }
  t.mock.method(ImapSession, 'open', async () => session as unknown as ImapSession)
  const endpoints = {} as MailboxEndpoints // The static transport seam is mocked, not DNS or TLS policy.
  const cursor = mailboxMailCursor({ folder, offset: 0, windowUpper: 214, uidValidity: 7, uidRange: range })
  const page = await listMailboxMailThreads(endpoints, { accountId: 'fixture', folder, cursor,
    uidRange: range, pageSize: 25 }, { timeoutMs: 1, threadTokenSecret: 'synthetic-thread-key' })
  assert.equal(page.items.length, 2)
  assert.equal(page.nextCursor, undefined)
  const detail = await readMailboxMailConversation(endpoints, { accountId: 'fixture', folder,
    threadId: page.items[0]!.id, uidRange: range }, { timeoutMs: 1, threadTokenSecret: 'synthetic-thread-key' })
  assert.ok(detail)
  assert.ok(detail.messages.every((message) =>
    Number(message.id) >= range.uidFrom && Number(message.id) < range.uidUntil))
  assert.ok(commands.every((command) => command.startsWith('UID 210:') || command.startsWith('UID 215:')))
})
