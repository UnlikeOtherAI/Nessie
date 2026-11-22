import assert from 'node:assert/strict'
import { connect, createServer, type Socket } from 'node:net'
import test from 'node:test'

import { ImapSession } from '../src/imap.js'
import type { MailboxEndpoints } from '../src/mailbox-client.js'
import { listMailboxMailThreads, readMailboxMailConversation } from '../src/mailbox-mail-surface.js'
import { markMailboxMessagesRead } from '../src/mailbox-disposition.js'

/** Real wire fixture: header indexing misses valid references, THREAD splits them. */
test('list and reader agree when the provider does not index structural thread headers', async (t) => {
  const commands: string[] = []
  const bodyUids: number[] = []
  const structure = '("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 12 1 NIL NIL NIL)'
  const root = 'root@example.test'
  const rows = [
    { uid: 182, id: root, subject: 'Proposal attachment follow-up', refs: '', flags: '\\Seen' },
    { uid: 183, id: 'reply@example.test', subject: 'Nessie human Send verification',
      refs: `In-Reply-To: <${root}>\r\nReferences: <${root}>\r\n`, flags: '' },
    { uid: 184, id: 'other@example.test', subject: 'Proposal attachment follow-up', refs: '', flags: '' },
  ]
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    socket.write('* OK fixture IMAP4rev1 ready\r\n')
    let buffer = Buffer.alloc(0)
    let literalBytes = 0
    let command = ''
    let tag = ''
    const respond = () => {
      commands.push(command)
      if (/ SELECT /.test(command)) {
        socket.write(`* ${rows.length} EXISTS\r\n* OK [UIDVALIDITY 7]\r\n* OK [UIDNEXT 186]\r\n`)
      } else if (/ UID SEARCH /.test(command)) {
        // Reproduce both provider failures, rather than making the fixture's
        // header index silently work when the reader changes its commands.
        const range = / UID SEARCH UID (\d+):(\d+)$/.exec(command)
        const selection = / UID SEARCH UID ([\d,]+)$/.exec(command)?.[1]?.split(',').map(Number)
        const found = rows.filter((row) => range ? row.uid >= Number(range[1]) && row.uid <= Number(range[2])
          : selection?.includes(row.uid))
        socket.write(`* SEARCH${found.map((row) => ` ${row.uid}`).join('')}\r\n`)
      } else if (/ UID THREAD /.test(command)) {
        socket.write(`* THREAD ${rows.map((row) => `(${row.uid})`).join('')}\r\n`)
      } else if (/ UID STORE /.test(command)) {
        const marked = / UID STORE ([\d,]+) /.exec(command)?.[1]?.split(',').map(Number) ?? []
        for (const row of rows) if (marked.includes(row.uid)) row.flags = '\\Seen'
      } else if (/ UID FETCH /.test(command)) {
        const uids = / UID FETCH ([\d,]+)/.exec(command)?.[1]?.split(',').map(Number) ?? []
        for (const row of rows.filter((candidate) => uids.includes(candidate.uid))) {
          if (/BODY\.PEEK\[HEADER\.FIELDS/.test(command)) {
            const headers = `From: sender@example.test\r\nTo: reader@example.test\r\nMessage-ID: <${row.id}>\r\n`
              + `Subject: ${row.subject}\r\nDate: Tue, 13 Oct 2026 09:${String(row.uid - 180).padStart(2, '0')}:00 +0000\r\n${row.refs}\r\n`
            socket.write(`* 1 FETCH (UID ${row.uid} FLAGS (${row.flags}) BODY[HEADER.FIELDS (MESSAGE-ID)] `
              + `{${Buffer.byteLength(headers)}}\r\n${headers} BODYSTRUCTURE ${structure})\r\n`)
          } else if (/BODY\.PEEK\[TEXT\]<0\.\d+>/.test(command)) {
            bodyUids.push(row.uid)
            if (row.uid === 185) continue
            const body = `Rendered ${row.uid}`
            socket.write(`* 1 FETCH (UID ${row.uid} BODY[TEXT]<0> {${Buffer.byteLength(body)}}\r\n${body})\r\n`)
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
          buffer = buffer.subarray(literalBytes)
          literalBytes = 0
        }
        const index = buffer.indexOf('\r\n')
        if (index < 0) return
        const line = buffer.subarray(0, index).toString('utf8')
        buffer = buffer.subarray(index + 2)
        const leading = /^(n\d+) /.exec(line)
        if (leading) tag = leading[1]!
        command += line
        const literal = /\{(\d+)\}$/.exec(line)
        if (literal) {
          literalBytes = Number(literal[1])
          socket.write('+ ready\r\n')
        } else respond()
      }
    })
  })
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close() })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  t.mock.method(ImapSession, 'open', async () => {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const opened = connect({ host: '127.0.0.1', port })
      opened.once('connect', () => resolve(opened))
      opened.once('error', reject)
    })
    return ImapSession.handshake(socket, { host: 'mail.example.test', port: 993, security: 'tls' },
      { username: 'fixture', password: 'synthetic' }, { timeoutMs: 2_000 })
  })
  const endpoints = {} as MailboxEndpoints // Replace only dial, keeping the actual IMAP protocol.
  const options = { timeoutMs: 2_000, threadTokenSecret: 'synthetic-thread-key' }
  const probe = await ImapSession.open({ host: 'mail.example.test', port: 993, security: 'tls' },
    { username: 'fixture', password: 'synthetic' }, options)
  await probe.selectFolder('INBOX')
  assert.deepEqual(await probe.searchUids(['UID 182:185 HEADER MESSAGE-ID ', { literal: root }]), [])
  assert.deepEqual(await probe.threadReferencesUids(['UID 182:185']), [[182], [183], [184]])
  probe.close()
  const beforeReads = commands.length
  const page = await listMailboxMailThreads(endpoints, { accountId: 'fixture', pageSize: 25 }, options)
  const thread = page.items.find((row) => row.messageCount === 2)
  assert.ok(thread)
  assert.equal(thread.unread, true)
  assert.equal(page.items.length, 2, 'matching subjects do not join unrelated messages')
  const detail = await readMailboxMailConversation(endpoints, { accountId: 'fixture', threadId: thread.id }, options)
  assert.deepEqual(detail?.messages.map((row) => row.id), ['182', '183'])
  assert.deepEqual(detail?.messages.map(row => row.references), [[], [root]])
  assert.deepEqual(detail?.messages.map((row) => row.body), ['Rendered 182', 'Rendered 183'])
  assert.equal(detail?.earlierMessagesMayExist, false)
  assert.ok(bodyUids.includes(183), 'the unread reply was actually rendered')
  assert.ok(!bodyUids.includes(184), 'unrelated headers never authorize a body read')
  const readCommands = commands.slice(beforeReads)
  assert.ok(readCommands.filter((command) => /UID SEARCH/.test(command))
    .every((command) => /UID SEARCH UID \d+:\d+$/.test(command)), 'all searches are bounded UID-only windows')
  assert.ok(!readCommands.some((command) => /UID THREAD|UID STORE|BODY\[(?:TEXT|HEADER)/.test(command)),
    'discovery and reads remain PEEK, without provider threading or flag writes')
  assert.equal(rows.find((row) => row.uid === 183)?.flags, '', 'rendering leaves the unread reply untouched')
  const marked = await markMailboxMessagesRead(endpoints,
    { uidValidity: 7, uids: detail!.messages.map((row) => Number(row.id)) }, options, async (store) => store())
  assert.equal(marked, 2)
  assert.ok(commands.some((command) => /UID STORE 182,183 \+FLAGS\.SILENT \(\\Seen\)$/.test(command)))
  assert.equal(rows.find((row) => row.uid === 183)?.flags, '\\Seen')
  assert.equal(rows.find((row) => row.uid === 184)?.flags, '', 'unrelated mail remains unread')
  // A later related header without a body must not be claimed as rendered/read.
  rows.push({ uid: 185, id: 'missing-body@example.test', subject: 'Another reply',
    refs: `In-Reply-To: <${root}>\r\n`, flags: '' })
  const partial = await readMailboxMailConversation(endpoints, { accountId: 'fixture', threadId: thread.id }, options)
  assert.deepEqual(partial?.messages.map((row) => row.id), ['182', '183'])
  assert.equal(partial?.earlierMessagesMayExist, true, 'missing text remains disclosed')
  assert.equal(rows.find((row) => row.uid === 185)?.flags, '', 'unrendered related mail remains unread')
})
