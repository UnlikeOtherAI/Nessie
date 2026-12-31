import assert from 'node:assert/strict'
import test from 'node:test'

import { parseImapBodyStructure } from '../src/imap-bodystructure.js'
import type { ImapPart, ImapSession } from '../src/imap.js'
import { readReturnedMail } from '../src/mailbox-returned-mail.js'
import { fileSentCopy } from '../src/mailbox-sent-copy.js'
import { buildOutboundMime } from '../src/mime.js'

/** One mailbox on a server, as the two follow-up steps see it after a send. */
const list = (text: string) => ({ text, literals: [] as Buffer[] })
const written = (parts: ImapPart[]): string =>
  parts.map((part) => typeof part === 'string' ? part : part.literal.toString()).join('')

const SENT_AT = new Date('2026-12-30T08:05:09Z')
const copy = { imapHost: 'imap.example.test', smtpHost: 'smtp.example.test', messageId: 'nessie-1@example.test', sentAt: SENT_AT,
  mime: 'Subject: Hi\nMessage-ID: <nessie-1@example.test>\n\nHello\n' }

const server = (input: { folders: string[]; capabilities?: string[]; stored?: string[] }) => {
  const commands: string[] = []
  const stored = [...input.stored ?? []]
  const selected: string[] = []
  const session = {
    capabilities: async () => new Set(input.capabilities ?? ['IMAP4REV1', 'SPECIAL-USE']),
    run: async (parts: ImapPart[]) => {
      const command = written(parts)
      if (command.startsWith('LIST ')) return { text: 'OK', untagged: input.folders.map(list) }
      commands.push(command)
      if (command.startsWith('APPEND ')) stored.push(copy.messageId)
      return { text: 'OK', untagged: [] }
    },
    selectFolder: async (folder: string) => {
      selected.push(folder)
      return { messagesVisible: stored.length, uidNext: 1, uidValidity: 1 }
    },
    searchMessageIdUids: async (id: string) => stored.flatMap((value, index) => value === id ? [index + 1] : []),
  }
  return { commands, selected, session: session as unknown as ImapSession }
}

test('the copy is filed once in the folder the mailbox calls Sent, read, and dated when it left', async () => {
  const mailbox = server({ folders: ['* LIST () "/" "INBOX"', '* LIST (\\Sent) "/" "Odeslané"'] })
  assert.equal(await fileSentCopy(mailbox.session, copy), 'filed')
  assert.deepEqual(mailbox.selected, ['Odeslané'])
  assert.deepEqual(mailbox.commands, ['APPEND Odeslané (\\Seen) "30-Dec-2026 08:05:09 +0000" '
    + 'Subject: Hi\r\nMessage-ID: <nessie-1@example.test>\r\n\r\nHello\r\n'])
  // The next look, or another worker's, finds it there.
  assert.equal(await fileSentCopy(mailbox.session, copy), 'already_there')
  assert.equal(mailbox.commands.length, 1)
})

test('a provider that files sent mail itself is given no second copy', async () => {
  const folders = ['* LIST (\\Sent) "/" "Sent"']
  const capabilities = ['IMAP4REV1', 'X-GM-EXT-1']
  const gmail = server({ folders, capabilities })
  assert.equal(await fileSentCopy(gmail.session, { ...copy, smtpHost: 'smtp.gmail.com' }), 'provider_files_it')
  const microsoft = server({ folders })
  const office = { ...copy, imapHost: 'outlook.office365.com', smtpHost: 'smtp.office365.com' }
  assert.equal(await fileSentCopy(microsoft.session, office), 'provider_files_it')
  assert.deepEqual([...gmail.commands, ...microsoft.commands], [])

  // It files what its own server took. An email that left through another one is nowhere yet.
  for (const [session, sent] of [
    [server({ folders, capabilities }), { ...copy, smtpHost: 'smtp.relay.example' }],
    [server({ folders, capabilities }), { ...copy, smtpHost: 'smtp-relay.gmail.com' }],
    [server({ folders }), { ...office, smtpHost: 'example-test.mail.protection.outlook.com' }],
  ] as const) assert.equal(await fileSentCopy(session.session, sent), 'filed', sent.smtpHost)
})

test('a mailbox without a Sent folder gets one, named the way its other folders are', async () => {
  const flat = server({ folders: ['* LIST () "/" "INBOX"', '* LIST () "/" "Projects"'] })
  assert.equal(await fileSentCopy(flat.session, copy), 'filed')
  assert.deepEqual(flat.commands.slice(0, 2), ['CREATE Sent', 'SUBSCRIBE Sent'])
  const nested = server({ folders: ['* LIST () "." "INBOX"', '* LIST () "." "INBOX.Projects"'] })
  assert.equal(await fileSentCopy(nested.session, copy), 'filed')
  assert.deepEqual(nested.commands.slice(0, 2), ['CREATE INBOX.Sent', 'SUBSCRIBE INBOX.Sent'])
})

test('the sender’s copy names the blind recipients and is otherwise the message that left', () => {
  const email = { fromAddress: 'me@example.test', to: ['a@example.test'], bcc: ['b@example.test'],
    messageId: 'nessie-1@example.test', subject: 'Hi', text: 'Hello', date: SENT_AT }
  const left = buildOutboundMime(email)
  const kept = buildOutboundMime({ ...email, showBcc: true })
  assert.doesNotMatch(left, /b@example\.test/)
  assert.equal(kept.replace('Bcc: b@example.test\r\n', ''), left)
})

const STRUCTURE = parseImapBodyStructure('* 4 FETCH (UID 7 BODYSTRUCTURE ('
  + '("text" "plain" ("charset" "us-ascii") NIL "Notification" "7bit" 512 12)'
  + '("message" "delivery-status" NIL NIL "Delivery report" "7bit" 420)'
  + '("text" "rfc822-headers" NIL NIL "Headers" "7bit" 300 9) '
  + '"report" ("report-type" "delivery-status" "boundary" "b1")))')

const notification = (messageId: string, recipients: string[]) => ({
  headers: 'From: MAILER-DAEMON@mail.example.test\r\nSubject: Undelivered\r\nAuto-Submitted: auto-replied\r\n'
    + 'Content-Type: multipart/report; report-type=delivery-status; boundary=b1\r\n\r\n',
  status: ['Reporting-MTA: dns; mail.example.test', '', ...recipients, ''].join('\r\n'),
  returned: `Subject: Hi\r\nMessage-ID: <${messageId}>\r\n\r\n`,
})
type Notification = ReturnType<typeof notification>

const inbox = (folders: Record<string, Notification[]>, indexesContentType = true) => {
  let open: Notification[] = []
  const searches: string[] = []
  const session = {
    capabilities: async () => new Set(['IMAP4REV1', 'SPECIAL-USE']),
    run: async () => ({ text: 'OK', untagged: ['* LIST () "/" "INBOX"', '* LIST (\\Junk) "/" "Spam"'].map(list) }),
    selectFolder: async (folder: string) => {
      open = folders[folder] ?? []
      return { messagesVisible: open.length, uidNext: open.length + 1, uidValidity: 1 }
    },
    searchUids: async (criteria: ImapPart[]) => {
      const search = written(criteria)
      searches.push(search)
      return search.includes('CONTENT-TYPE') && !indexesContentType ? [] : open.map((_, index) => index + 1).reverse()
    },
    fetchMessages: async (uids: number[]) => uids.map((uid) => ({
      uid, raw: Buffer.from(open[uid - 1]!.headers), flags: [], bodyStructure: STRUCTURE,
      internalDate: '30-Dec-2026 08:06:00 +0000',
    })),
    fetchBodySection: async (uid: number, section: string) =>
      Buffer.from(section === '2' ? open[uid - 1]!.status : open[uid - 1]!.returned),
  }
  return { searches, session: session as unknown as ImapSession }
}

const GONE = ['Final-Recipient: rfc822; gone@example.org', 'Action: failed', 'Status: 5.1.1',
  'Diagnostic-Code: smtp; 550 5.1.1 No such user']
const watched = { messageIds: new Set(['nessie-1@example.test']), since: SENT_AT }

test('a returned email is tied to the send it answers, wherever the mailbox filed the notice', async () => {
  const mailbox = inbox({
    INBOX: [notification('someone-else@example.test', GONE)],
    Spam: [notification('nessie-1@example.test', GONE)],
  })
  assert.deepEqual(await readReturnedMail(mailbox.session, watched), [{
    address: 'gone@example.org', detail: '550 5.1.1 No such user', messageId: 'nessie-1@example.test',
    reason: 'address_not_found', reportedAt: new Date('2026-12-30T08:06:00Z'),
  }])
  assert.match(mailbox.searches[0]!, /^SINCE 29-Dec-2026 HEADER CONTENT-TYPE delivery-status$/)
})

test('a server that cannot search by content type has its newest mail read instead', async () => {
  const mailbox = inbox({ INBOX: [notification('nessie-1@example.test', GONE)] }, false)
  const [returned] = await readReturnedMail(mailbox.session, watched)
  assert.equal(returned?.address, 'gone@example.org')
})

test('a report about another email in the conversation says nothing about this one', async () => {
  const later = notification('later@example.test', GONE)
  const mailbox = inbox({ INBOX: [
    { ...later, headers: `In-Reply-To: <later@example.test>\r\nReferences: <nessie-1@example.test> <later@example.test>\r\n${later.headers}` },
  ] })
  assert.deepEqual(await readReturnedMail(mailbox.session, watched), [])
  // One that returns no headers names its email in its own: the last it refers to.
  const bare = { ...later, returned: '' }
  const about = async (references: string) => (await readReturnedMail(inbox({ INBOX: [
    { ...bare, headers: `References: ${references}\r\n${later.headers}` }] }).session, watched)).length
  assert.equal(await about('<first@example.test> <nessie-1@example.test>'), 1)
  assert.equal(await about('<nessie-1@example.test> <later@example.test>'), 0)
})

test('an answer with somebody’s report attached is a letter, not a report', async () => {
  const letter = notification('nessie-1@example.test', GONE)
  const mailbox = inbox({ INBOX: [{ ...letter, headers: 'From: ada@example.org\r\nIn-Reply-To: <nessie-1@example.test>\r\n'
    + 'Content-Type: multipart/mixed; boundary=b1\r\n\r\n' }] })
  assert.deepEqual(await readReturnedMail(mailbox.session, watched), [])
})

test('a report behind many newer ones is still read', async () => {
  const mailbox = inbox({ INBOX: [notification('nessie-1@example.test', GONE),
    ...Array.from({ length: 120 }, (_, index) => notification(`other-${index}@example.test`, GONE))] })
  assert.equal((await readReturnedMail(mailbox.session, watched)).length, 1)
})

test('a delay, and a notice about nobody’s watched email, change nothing', async () => {
  const delayed = GONE.map((line) => line === 'Action: failed' ? 'Action: delayed' : line)
  const mailbox = inbox({ INBOX: [notification('nessie-1@example.test', delayed),
    notification('nessie-2@example.test', GONE)] })
  assert.deepEqual(await readReturnedMail(mailbox.session, watched), [])
  assert.deepEqual(await readReturnedMail(mailbox.session, { messageIds: new Set(), since: SENT_AT }), [])
})
