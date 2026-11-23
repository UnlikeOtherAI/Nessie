import assert from 'node:assert/strict'
import { connect, createServer, type Socket } from 'node:net'
import test, { type TestContext } from 'node:test'

import { dialTls } from '../src/dial.js'
import { ImapSession, type ImapSessionOptions } from '../src/imap.js'
import type { MailboxEndpoints } from '../src/mailbox-client.js'
import { listMailboxMailThreads, readMailboxMailConversation } from '../src/mailbox-mail-surface.js'
import { MailReadAbortedError } from '../src/wire.js'

type Row = { uid: number; id: string; subject: string; refs: string; flags: string; body: string }

const ENDPOINT = { host: 'mail.example.test', port: 993, security: 'tls' as const }
const CREDENTIALS = { username: 'fixture', password: 'synthetic' }
const STRUCTURE = '("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 12 1 NIL NIL NIL)'
const ROOT = 'root@example.test'

/**
 * A real IMAP wire fixture. Its SEARCH honours only the UID window, so any
 * draft or deleted message is still offered to the client: the client's own
 * filter is what is under test, not the server's criteria handling.
 */
const fixture = async (t: TestContext, rows: Row[], options: { stallFetch?: boolean } = {}) => {
  const commands: string[] = []
  const sockets = new Set<Socket>()
  const closed: Socket[] = []
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => { sockets.delete(socket); closed.push(socket) })
    socket.on('error', () => undefined)
    socket.write('* OK fixture IMAP4rev1 ready\r\n')
    let buffer = Buffer.alloc(0)
    let literalBytes = 0
    let command = ''
    let tag = ''
    const respond = () => {
      commands.push(command)
      if (/ (?:SELECT|EXAMINE) /.test(command)) {
        socket.write(`* ${rows.length} EXISTS\r\n* OK [UIDVALIDITY 7]\r\n* OK [UIDNEXT 200]\r\n`)
      } else if (/ UID SEARCH /.test(command)) {
        const range = / UID SEARCH UID (\d+):(\d+)/.exec(command)
        const found = rows.filter((row) => range && row.uid >= Number(range[1]) && row.uid <= Number(range[2]))
        socket.write(`* SEARCH${found.map((row) => ` ${row.uid}`).join('')}\r\n`)
      } else if (/ UID FETCH /.test(command)) {
        if (options.stallFetch) { command = ''; return }
        const uids = / UID FETCH ([\d,]+)/.exec(command)?.[1]?.split(',').map(Number) ?? []
        for (const row of rows.filter((candidate) => uids.includes(candidate.uid))) {
          if (/BODY\.PEEK\[HEADER\.FIELDS/.test(command)) {
            const headers = `From: buyer@example.test\r\nTo: support@example.test\r\nMessage-ID: <${row.id}>\r\n`
              + `Subject: ${row.subject}\r\nDate: Tue, 13 Oct 2026 09:${String(row.uid - 100).padStart(2, '0')}:00 +0000\r\n`
              + `${row.refs}\r\n`
            socket.write(`* 1 FETCH (UID ${row.uid} FLAGS (${row.flags}) BODY[HEADER.FIELDS (MESSAGE-ID)] `
              + `{${Buffer.byteLength(headers)}}\r\n${headers} BODYSTRUCTURE ${STRUCTURE})\r\n`)
          } else if (/BODY\.PEEK\[TEXT\]<0\.\d+>/.test(command)) {
            socket.write(`* 1 FETCH (UID ${row.uid} BODY[TEXT]<0> {${Buffer.byteLength(row.body)}}\r\n${row.body})\r\n`)
          }
        }
      }
      socket.write(`${tag} OK completed\r\n`)
      command = ''
    }
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (literalBytes) {
          if (buffer.byteLength < literalBytes) return
          command += buffer.subarray(0, literalBytes).toString('utf8')
          buffer = buffer.subarray(literalBytes)
          literalBytes = 0
        }
        const index = buffer.indexOf('\r\n')
        if (index < 0) return
        const line = buffer.subarray(0, index).toString('utf8')
        buffer = buffer.subarray(index + 2)
        const leading = /^(n\d+) /.exec(line)
        if (leading && !command) tag = leading[1]!
        const literal = /\{(\d+)\}$/.exec(line)
        if (literal) {
          command += line.slice(0, literal.index)
          literalBytes = Number(literal[1])
          socket.write('+ ready\r\n')
        } else {
          command += line
          respond()
        }
      }
    })
  })
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close() })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  // Replace only the vetted dial; the handshake, wire and options are the real ones.
  t.mock.method(ImapSession, 'open', async (_endpoint: unknown, _credentials: unknown, opened: ImapSessionOptions) => {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const client = connect({ host: '127.0.0.1', port })
      client.once('connect', () => resolve(client))
      client.once('error', reject)
    })
    return ImapSession.handshake(socket, ENDPOINT, CREDENTIALS, opened)
  })
  return { commands, closed, sockets }
}

const rows = (): Row[] => [
  { uid: 101, id: ROOT, subject: 'Revised quote', refs: '', flags: '', body: 'The revised quote is attached.' },
  { uid: 102, id: 'draft@example.test', subject: 'Re: Revised quote', flags: '\\Draft',
    refs: `In-Reply-To: <${ROOT}>\r\nReferences: <${ROOT}>\r\n`, body: 'UNSENT DRAFT WORDS' },
  { uid: 103, id: 'deleted@example.test', subject: 'Deleted only', refs: '', flags: '\\Seen \\Deleted',
    body: 'deleted words' },
]

const ENDPOINTS = {} as MailboxEndpoints
const options = (extra: Partial<ImapSessionOptions> & { externalReader?: boolean } = {}) => ({
  timeoutMs: 2_000, threadTokenSecret: 'synthetic-thread-key', ...extra,
})

test('an external listing opens read-only, asks for admitted mail and never groups a draft', async (t) => {
  const { commands } = await fixture(t, rows())
  const page = await listMailboxMailThreads(ENDPOINTS, {
    accountId: 'support', pageSize: 10, query: 'revised quote', from: 'buyer@', subject: 'quote',
    since: new Date('2026-10-01T00:00:00Z'), unreadOnly: true,
  }, options({ externalReader: true }))
  assert.deepEqual(page.items.map((item) => [item.subject, item.messageCount, item.snippet.includes('DRAFT')]),
    [['Revised quote', 1, false]], 'the draft reply and the deleted message are gone')
  assert.ok(commands.some((command) => / EXAMINE INBOX$/.test(command)))
  assert.ok(!commands.some((command) => / SELECT /.test(command)))
  const search = commands.find((command) => / UID SEARCH /.test(command))
  assert.equal(search?.replace(/^n\d+ /, ''),
    'UID SEARCH UID 100:199 UNSEEN UNDRAFT UNDELETED FROM buyer@ SUBJECT quote TEXT revised quote SINCE 01-Oct-2026')
  assert.ok(!commands.some((command) => /UID STORE|BODY\[(?:TEXT|HEADER)/.test(command)))
})

test('an external thread read leaves out drafts and refuses a deleted seed', async (t) => {
  const mail = rows()
  const { commands } = await fixture(t, mail)
  const external = options({ externalReader: true })
  const page = await listMailboxMailThreads(ENDPOINTS, { accountId: 'support', pageSize: 10 }, external)
  const thread = page.items.find((item) => item.subject === 'Revised quote')
  assert.ok(thread)
  const detail = await readMailboxMailConversation(ENDPOINTS, { accountId: 'support', threadId: thread.id }, external)
  assert.deepEqual(detail?.messages.map((message) => message.body), ['The revised quote is attached.'])
  assert.ok(!commands.some((command) => /UID STORE| SELECT |BODY\[(?:TEXT|HEADER)/.test(command)))
  assert.deepEqual(mail.map((row) => row.flags), ['', '\\Draft', '\\Seen \\Deleted'], 'no flag changed')
  // A person's own listing of the same mailbox still sees the deleted message as its own thread.
  const person = await listMailboxMailThreads(ENDPOINTS, { accountId: 'support', pageSize: 10 }, options())
  const deleted = person.items.find((item) => item.subject === 'Deleted only')
  assert.ok(deleted)
  assert.ok(commands.some((command) => / SELECT INBOX$/.test(command)), 'the person-facing open is unchanged')
  assert.equal(await readMailboxMailConversation(ENDPOINTS, { accountId: 'support', threadId: deleted.id }, external),
    null, 'a person-issued reference to a deleted message is not readable externally')
})

test('aborting an external read destroys the socket of a stalled command', async (t) => {
  const { closed, sockets } = await fixture(t, rows(), { stallFetch: true })
  const controller = new AbortController()
  const started = Date.now()
  const pending = listMailboxMailThreads(ENDPOINTS, { accountId: 'support', pageSize: 10 },
    { ...options({ externalReader: true }), timeoutMs: 60_000, signal: controller.signal })
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(sockets.size, 1, 'the FETCH is in flight')
  controller.abort()
  await assert.rejects(pending, MailReadAbortedError)
  assert.ok(Date.now() - started < 5_000, 'cancellation does not wait for the read deadline')
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(sockets.size, 0)
  assert.equal(closed.length, 1, 'the server saw its connection close')
})

test('an already-cancelled read neither logs in nor dials', async (t) => {
  const { commands } = await fixture(t, rows())
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(listMailboxMailThreads(ENDPOINTS, { accountId: 'support', pageSize: 10 },
    { ...options({ externalReader: true }), signal: controller.signal }), MailReadAbortedError)
  assert.ok(!commands.some((command) => /LOGIN/.test(command)))
  let looked = false
  await assert.rejects(dialTls({ host: 'mail.example.test', port: 993 }, {
    timeoutMs: 2_000, signal: controller.signal, resolveHost: async () => { looked = true; return ['192.0.2.1'] },
  }), MailReadAbortedError)
  assert.equal(looked, false)
})
