import assert from 'node:assert/strict'
import { connect, createServer, type Socket } from 'node:net'
import test from 'node:test'

import { ImapSession } from '../src/imap.js'
import { markSelectedMailboxMessagesRead, validateMailboxMarkReadInput } from '../src/mailbox-disposition.js'
import { readSelectedMailboxMessage } from '../src/mailbox-client.js'

/** Real protocol socket; production dial validation remains unchanged. */
const fixture = async (validity = 7, found = '13 12', headers?: string) => {
  const seen: string[] = []
  const server = createServer(socket => {
    socket.on('error', () => undefined)
    socket.write('* OK fixture ready\r\n')
    let buffer = Buffer.alloc(0)
    let literal = 0
    let tag = ''
    let select = false
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (literal) {
          if (buffer.length < literal) return
          seen.push(`literal:${buffer.subarray(0, literal).toString()}`)
          buffer = buffer.subarray(literal)
          literal = 0
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.subarray(0, end).toString()
        buffer = buffer.subarray(end + 2)
        seen.push(line)
        const leading = /^(n\d+)\s/.exec(line)
        if (leading) tag = leading[1]!
        const announced = /\{(\d+)\}$/.exec(line)
        if (announced) {
          literal = Number(announced[1])
          select = line.includes(' SELECT ')
          socket.write('+ literal ready\r\n')
        } else if (select) {
          select = false
          socket.write(`* 2 EXISTS\r\n* OK [UIDVALIDITY ${validity}] valid\r\n${tag} OK selected\r\n`)
        } else if (line.includes(' UID SEARCH ')) {
          socket.write(`* SEARCH ${found}\r\n${tag} OK searched\r\n`)
        } else if (line.includes(' UID FETCH ') && headers) {
          socket.write(`* 1 FETCH (UID 13 BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)] `
            + `{${Buffer.byteLength(headers)}}\r\n${headers})\r\n${tag} OK fetched\r\n`)
        } else socket.write(`${tag} OK done\r\n`)
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const socket = await new Promise<Socket>((resolve, reject) => {
    const client = connect({ host: '127.0.0.1', port: (server.address() as { port: number }).port })
    client.once('connect', () => resolve(client)); client.once('error', reject)
  })
  const session = await ImapSession.handshake(socket, { host: 'mail.example.test', port: 993, security: 'tls' },
    { username: 'fixture', password: 'fixture' }, { timeoutMs: 2_000 })
  return { seen, session, close: () => { session.close(); server.close() } }
}

test('mark-read wire uses exact UIDs, silent additive Seen and current UIDVALIDITY', async () => {
  const f = await fixture()
  try {
    let admitted = 0
    const count = await markSelectedMailboxMessagesRead(f.session, { uidValidity: 7, uids: [13, 12] }, async store => {
      assert.equal(f.seen.some(line => line.includes(' UID STORE ')), false)
      admitted += 1
      await store()
    })
    assert.equal(count, 2)
    assert.equal(admitted, 1)
    assert.ok(f.seen.includes('n4 UID STORE 13,12 +FLAGS.SILENT (\\Seen)'))
    assert.ok(f.seen.includes('n3 UID SEARCH UID 13,12'))
    assert.equal(f.seen.some(line => /\*|:|FLAGS \(/.test(line) && line.includes(' UID STORE ')), false)
  } finally { f.close() }
})

test('a reply reference reads its exact non-INBOX folder and UIDVALIDITY using PEEK', async () => {
  const f = await fixture(7, '13', 'From: recruiter@example.test\r\nSubject: Nabídka\r\nMessage-ID: <job@example.test>\r\n\r\n')
  try {
    const reply = await readSelectedMailboxMessage(f.session, { folder: 'Recruiting', uid: 13, uidValidity: 7 })
    assert.equal(reply?.messageId, 'job@example.test')
    assert.ok(f.seen.includes('literal:Recruiting'))
    assert.ok(f.seen.some(line => line.includes(' UID FETCH 13 ') && line.includes('BODY.PEEK')))
    assert.equal(f.seen.some(line => line.includes(' UID STORE ')), false)
  } finally { f.close() }
})

for (const folder of [undefined, 'INBOX', 'inbox', 'Recruiting'])
  test(`changed reply UIDVALIDITY is refused before FETCH in ${folder ?? 'default INBOX'}`, async () => {
  const f = await fixture(8)
  try {
    await assert.rejects(readSelectedMailboxMessage(f.session, { folder, uid: 13, uidValidity: 7 }),
      /UIDVALIDITY changed/)
    assert.ok(f.seen.includes(`literal:${folder ?? 'INBOX'}`))
    assert.equal(f.seen.some(line => line.includes(' UID FETCH ')), false)
  } finally { f.close() }
})

for (const scenario of [
  { name: 'UIDVALIDITY changed', validity: 8, found: '13 12', deny: false },
  { name: 'a UID disappeared', validity: 7, found: '13', deny: false },
  { name: 'owner/grant revoked before STORE', validity: 7, found: '13 12', deny: true },
]) test(`no STORE if ${scenario.name}`, async () => {
  const f = await fixture(scenario.validity, scenario.found)
  try {
    await assert.rejects(markSelectedMailboxMessagesRead(f.session, { uidValidity: 7, uids: [13, 12] }, async store => {
      if (scenario.deny) throw new Error('grant revoked')
      await store()
    }))
    assert.equal(f.seen.some(line => line.includes(' UID STORE ')), false)
  } finally { f.close() }
})

test('invalid or unbounded UID references are refused before any protocol interaction', () => {
  for (const input of [
    { uidValidity: 0, uids: [13] }, { uidValidity: 7, uids: [] }, { uidValidity: 7, uids: [13, 13] },
    { uidValidity: 7, uids: [-1] }, { uidValidity: 7, uids: [0x100000000] },
    { uidValidity: 7, uids: [1.5] }, { uidValidity: 7, uids: Array.from({ length: 51 }, (_, i) => i + 1) },
  ]) assert.throws(() => validateMailboxMarkReadInput(input))
})
