import assert from 'node:assert/strict'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { after, describe, test } from 'node:test'

import { ImapSession, type ImapPart } from '../src/imap.js'
import { MAX_MAILBOX_SEARCH_WINDOWS, mailboxSendSessionOver, searchMailboxUids } from '../src/mailbox-client.js'
import { MailWire, MailWireError } from '../src/wire.js'
import { closeSmtpSession, deliverOverSmtp, runSmtpHandshake, sendOverSmtp, SmtpError } from '../src/smtp.js'
import { classifySmtpRefusal } from '../src/smtp-refusal.js'
import { dialPlain, dialTls } from '../src/dial.js'
import { buildOutboundMime, parseInboundEmail } from '../src/mime.js'
import type { MailEndpoint } from '../src/dial.js'

/**
 * The SMTP and IMAP clients driven against a scripted server over a real
 * socket. Loopback is refused by the dialer on purpose, so these exercise the
 * protocol half (`runSmtpHandshake` / `ImapSession.handshake`) and the dial's
 * refusals are asserted separately below.
 */

const servers: Server[] = []

after(() => {
  for (const server of servers) server.close()
})

/** A server that replies to each received line from a script. */
const scriptedServer = async (
  handle: (line: string, socket: Socket) => void,
  greeting: string,
): Promise<number> => {
  const server = createServer((socket) => {
    socket.on('error', () => undefined)
    socket.write(greeting)
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        const index = buffer.indexOf('\r\n')
        if (index < 0) break
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        handle(line, socket)
      }
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as { port: number }).port
}

const openSocket = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
  })

const endpoint = (security: MailEndpoint['security']): MailEndpoint => ({
  host: 'mail.example.com',
  port: 993,
  security,
})

const options = { clientName: 'example.com', timeoutMs: 2_000 }

describe('SMTP client', () => {
  test('refuses envelope and greeting injection before writing an SMTP command', async () => {
    const session = { wire: { write: () => undefined } } as never
    await assert.rejects(
      sendOverSmtp(session, {
        from: 'agent@example.com\r\nRCPT TO:<attacker@example.com>',
        mime: 'Subject: Hi\r\n\r\nHello',
        recipients: ['person@example.com'],
      }),
      /line break/,
    )
    await assert.rejects(
      runSmtpHandshake({} as Socket, endpoint('tls'), {
        password: 'hunter2', username: 'agent@example.com',
      }, { ...options, clientName: 'example.com\r\nMAIL FROM:<attacker@example.com>' }),
      /client name is invalid/,
    )
  })

  test('greets, authenticates and delivers a message with binary files', async () => {
    const seen: string[] = []
    const accepted: { bytes: Buffer; observedAt: Date }[] = []
    const reply = '250-mail.example.com accepted\r\n250 2.0.0 Ok: queued as ABC\r\n'
    let body = ''
    let inData = false
    const port = await scriptedServer((line, socket) => {
      if (inData) {
        if (line === '.') {
          inData = false
          socket.write(reply)
          return
        }
        body += `${line}\n`
        return
      }
      seen.push(line)
      if (line.startsWith('EHLO')) {
        socket.write('250-mail.example.com\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 10240000\r\n')
        return
      }
      if (line.startsWith('AUTH PLAIN')) {
        socket.write('235 2.7.0 Authentication successful\r\n')
        return
      }
      if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) {
        socket.write('250 2.1.0 Ok\r\n')
        return
      }
      if (line === 'DATA') {
        inData = true
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
        return
      }
      if (line === 'QUIT') socket.write('221 2.0.0 Bye\r\n')
    }, '220 mail.example.com ESMTP\r\n')

    const session = await runSmtpHandshake(
      await openSocket(port),
      endpoint('tls'),
      { password: 'hunter2', username: 'agent@example.com' },
      options,
    )
    await sendOverSmtp(session, {
      from: 'agent@example.com',
      mime: 'Subject: Hi\r\n\r\nHello\r\n.\r\nnot the end\r\n',
      recipients: ['someone@example.org'],
    })
    await sendOverSmtp(session, {
      from: 'agent@example.com',
      mime: buildOutboundMime({ fromAddress: 'agent@example.com', to: ['someone@example.org'],
        messageId: 'wire@example.com', subject: 'Hi', text: 'Hello\r\n.\r\nnot the end\r\n',
        attachments: [{ filename: 'žluťoučký.pdf', contentType: 'application/pdf', content: Buffer.from([0, 255, 1]) }],
      }),
      recipients: ['someone@example.org'],
    }, { onAccepted: (bytes, observedAt) => { accepted.push({ bytes, observedAt }) } })
    closeSmtpSession(session)

    assert.equal(accepted.length, 1)
    const observation = accepted[0]!
    assert.deepEqual(observation.bytes, Buffer.from(reply))
    assert.ok(observation.observedAt.getTime() <= Date.now())

    const auth = seen.find((line) => line.startsWith('AUTH PLAIN'))
    assert.ok(auth, 'the client authenticated')
    assert.equal(
      Buffer.from(auth.slice('AUTH PLAIN '.length), 'base64').toString('utf8'),
      '\0agent@example.com\0hunter2',
    )
    assert.ok(seen.includes('MAIL FROM:<agent@example.com>'))
    assert.ok(seen.includes('RCPT TO:<someone@example.org>'))
    // A body line of "." must arrive dot-stuffed, or it would end the message
    // early and the rest would be interpreted as SMTP commands.
    assert.ok(body.includes('..'), 'the lone dot was stuffed')
    assert.ok(body.includes('not the end'), 'the body continued past the stuffed dot')
    const parsed = await parseInboundEmail(body.slice(body.indexOf('From: agent@example.com')))
    assert.equal(parsed.attachments[0]?.filename, 'žluťoučký.pdf')
    assert.equal(parsed.attachments[0]?.contentType, 'application/pdf')
    assert.deepEqual(parsed.attachments[0]?.content, Buffer.from([0, 255, 1]))
  })


  test('a connection lost after DATA produces no acceptance observation', async () => {
    let inData = false
    let bodyEnded = false
    const port = await scriptedServer((line, socket) => {
      if (inData) {
        if (line === '.') { bodyEnded = true; socket.destroy() }
      } else if (line.startsWith('EHLO')) {
        socket.write('250 AUTH PLAIN\r\n')
      } else if (line.startsWith('AUTH')) {
        socket.write('235 authentication successful\r\n')
      } else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) {
        socket.write('250 accepted\r\n')
      } else if (line === 'DATA') {
        inData = true
        socket.write('354 continue\r\n')
      }
    }, '220 mail.example.com ESMTP\r\n')
    const session = await runSmtpHandshake(await openSocket(port), endpoint('tls'),
      { password: 'fixture', username: 'sender@example.com' }, options)
    try {
      await assert.rejects(sendOverSmtp(session, {
        from: 'sender@example.com', recipients: ['recipient@example.org'],
        mime: 'Subject: invoice\r\n\r\nFixture PDF',
      }, { onAccepted: () => assert.fail('unacknowledged DATA was accepted') }))
      assert.equal(bodyEnded, true)
    } finally { closeSmtpSession(session) }
  })

  test('refuses to authenticate over a STARTTLS server that does not offer it', async () => {
    const port = await scriptedServer((line, socket) => {
      if (line.startsWith('EHLO')) socket.write('250-mail.example.com\r\n250 AUTH PLAIN\r\n')
    }, '220 mail.example.com ESMTP\r\n')

    await assert.rejects(
      runSmtpHandshake(
        await openSocket(port),
        endpoint('starttls'),
        { password: 'hunter2', username: 'agent@example.com' },
        options,
      ),
      /does not offer STARTTLS/,
      'a missing upgrade is a downgrade, not a fallback',
    )
  })

  test('reports a rejected password as an authentication failure', async () => {
    const port = await scriptedServer((line, socket) => {
      if (line.startsWith('EHLO')) socket.write('250-mail.example.com\r\n250 AUTH PLAIN\r\n')
      if (line.startsWith('AUTH PLAIN')) socket.write('535 5.7.8 Bad credentials\r\n')
    }, '220 mail.example.com ESMTP\r\n')

    await assert.rejects(
      runSmtpHandshake(
        await openSocket(port),
        endpoint('tls'),
        { password: 'wrong', username: 'agent@example.com' },
        options,
      ),
      (error: unknown) => (error as { kind?: string }).kind === 'auth',
      'only this shape flips a connection to needs_reauthorization',
    )
  })
})

describe('an SMTP session carrying several messages', () => {
  /**
   * A submission server that answers each step of a transaction from the
   * test's own table. `body` answering null says nothing after the message.
   */
  const submission = async (answers: {
    mail?: () => string
    rcpt?: (to: string) => string
    body?: (to: string) => string | null
    /** A server that takes its time over what it was handed before it answers. */
    bodyAnswerAfterMs?: number
    dropAt?: 'MAIL'
  } = {}) => {
    const seen: string[] = []
    const bodies: string[] = []
    let to = ''
    let body: string | null = null
    const port = await scriptedServer((line, socket) => {
      if (body !== null) {
        if (line !== '.') { body += `${line}\n`; return }
        bodies.push(body)
        body = null
        const reply = answers.body ? answers.body(to) : '250 2.0.0 Ok: queued'
        if (reply === null) return
        if (answers.bodyAnswerAfterMs) setTimeout(() => socket.write(`${reply}\r\n`), answers.bodyAnswerAfterMs)
        else socket.write(`${reply}\r\n`)
        return
      }
      seen.push(line)
      if (line.startsWith('EHLO')) socket.write('250-mail.example.com\r\n250 AUTH PLAIN\r\n')
      else if (line.startsWith('AUTH')) socket.write('235 2.7.0 Authentication successful\r\n')
      else if (line.startsWith('MAIL FROM')) {
        if (answers.dropAt === 'MAIL') socket.destroy()
        else socket.write(`${answers.mail?.() ?? '250 2.1.0 Ok'}\r\n`)
      } else if (line.startsWith('RCPT TO')) {
        to = line.slice('RCPT TO:<'.length, -1)
        socket.write(`${answers.rcpt?.(to) ?? '250 2.1.5 Ok'}\r\n`)
      } else if (line === 'DATA') { body = ''; socket.write('354 Go ahead\r\n') }
      else if (line === 'RSET') socket.write('250 2.0.0 Ok\r\n')
      else if (line === 'QUIT') socket.write('221 2.0.0 Bye\r\n')
    }, '220 mail.example.com ESMTP\r\n')
    return { bodies, port, seen }
  }

  const signIn = async (port: number, timeoutMs = 2_000) => runSmtpHandshake(
    await openSocket(port), endpoint('tls'), { password: 'hunter2', username: 'news@example.com' },
    { clientName: 'example.com', timeoutMs },
  )

  const copyFor = (to: string) => ({
    from: 'news@example.com',
    mime: `Subject: October news\r\nMessage-ID: <nl-${to}>\r\n\r\nHello ${to}\r\n`,
    recipients: [to],
  })

  test('signs in once and hands over each message in its own transaction', async () => {
    const server = await submission()
    const session = await signIn(server.port)
    for (const to of ['ada@example.org', 'bao@example.org', 'cyd@example.org']) {
      assert.deepEqual(await deliverOverSmtp(session, copyFor(to)), { outcome: 'accepted' })
    }
    closeSmtpSession(session)

    assert.equal(server.seen.filter((line) => line.startsWith('AUTH')).length, 1)
    assert.equal(server.seen.filter((line) => line.startsWith('MAIL FROM')).length, 3)
    assert.deepEqual(server.bodies.map((body) => /Message-ID: <nl-([^>]+)>/.exec(body)?.[1]),
      ['ada@example.org', 'bao@example.org', 'cyd@example.org'])
  })

  test('a refused recipient is an answer about that recipient, and the session carries on', async () => {
    const server = await submission({
      rcpt: (to) => to.startsWith('gone') ? '550 5.1.1 The email account does not exist' : '250 2.1.5 Ok',
    })
    const session = await signIn(server.port)
    assert.equal((await deliverOverSmtp(session, copyFor('ada@example.org'))).outcome, 'accepted')
    const refused = await deliverOverSmtp(session, copyFor('gone@example.org'))
    assert.equal(refused.outcome, 'refused')
    assert.ok(refused.outcome === 'refused')
    assert.deepEqual(
      { code: refused.error.code, enhanced: refused.error.enhanced, stage: refused.error.stage },
      { code: 550, enhanced: '5.1.1', stage: 'rcpt' },
    )
    assert.equal(refused.error.reply, '550 5.1.1 The email account does not exist', "the server's own words are kept")
    assert.equal(classifySmtpRefusal(refused.error), 'recipientGone')
    assert.equal(refused.sessionOpen, true)
    assert.equal((await deliverOverSmtp(session, copyFor('cyd@example.org'))).outcome, 'accepted')
    closeSmtpSession(session)

    // The refused transaction is reset before the next one opens, and its body never left.
    const reset = server.seen.indexOf('RSET')
    assert.ok(reset > server.seen.indexOf('RCPT TO:<gone@example.org>'))
    assert.ok(reset < server.seen.indexOf('RCPT TO:<cyd@example.org>'))
    assert.equal(server.bodies.length, 2)
    assert.ok(server.bodies.every((body) => !body.includes('gone@example.org')))
  })

  test('421 is the server closing the channel: nothing more is asked of it', async () => {
    const server = await submission({ rcpt: () => '421 4.7.0 Too many messages, try again later' })
    const session = await signIn(server.port)
    const refused = await deliverOverSmtp(session, copyFor('ada@example.org'))
    assert.ok(refused.outcome === 'refused')
    assert.equal(refused.sessionOpen, false)
    assert.equal(classifySmtpRefusal(refused.error), 'notNow')
    assert.ok(!server.seen.includes('RSET'))
    session.close()
  })

  test('a reply after the body is an answer; only silence is unknown', async () => {
    const answered = await submission({ body: () => '554 5.2.0 Submission quota exceeded' })
    const session = await signIn(answered.port)
    const refused = await deliverOverSmtp(session, copyFor('ada@example.org'))
    assert.ok(refused.outcome === 'refused')
    assert.equal(refused.error.stage, 'body')
    assert.equal(refused.error.deliveryMayHaveStarted, true, 'the one-message callers keep their own reading')
    assert.equal(classifySmtpRefusal(refused.error), 'notNow', 'a refused body is never about the address')
    assert.equal(refused.sessionOpen, true)
    closeSmtpSession(session)

    const silent = await submission({ body: () => null })
    const stalled = await signIn(silent.port, 150)
    const unknown = await deliverOverSmtp(stalled, copyFor('ada@example.org'))
    assert.equal(unknown.outcome, 'unknown')
    assert.equal(silent.bodies.length, 1, 'the server has the whole message and never said so')
    stalled.close()

    // Only a 4yz or 5yz is a "no": anything else after the body says nothing about whether it arrived.
    for (const odd of ['252 2.0.0 Queued, probably', '', '354 Go on']) {
      const strange = await submission({ body: () => odd })
      const confused = await signIn(strange.port)
      assert.equal((await deliverOverSmtp(confused, copyFor('ada@example.org'))).outcome, 'unknown', odd)
      confused.close()
    }
  })

  test('the answer to the body may be waited for longer than any other read', async () => {
    const slow = await submission({ bodyAnswerAfterMs: 400 })
    const impatient = await signIn(slow.port, 150)
    assert.equal((await deliverOverSmtp(impatient, copyFor('ada@example.org'))).outcome, 'unknown',
      'at one read\'s deadline a slow scan is a message nobody can account for')
    impatient.close()

    const patient = await signIn(slow.port, 150)
    assert.deepEqual(
      await deliverOverSmtp(patient, copyFor('bao@example.org'), { bodyAnswerTimeoutMs: 2_000 }),
      { outcome: 'accepted' },
    )
    // Only that read waits: the next command is held to the ordinary deadline again.
    assert.deepEqual(await deliverOverSmtp(patient, copyFor('cyd@example.org'), { bodyAnswerTimeoutMs: 2_000 }),
      { outcome: 'accepted' })
    closeSmtpSession(patient)
  })

  test('a connection lost before the body left delivered nothing, and says so by throwing', async () => {
    const server = await submission({ dropAt: 'MAIL' })
    const session = await signIn(server.port)
    await assert.rejects(deliverOverSmtp(session, copyFor('ada@example.org')), MailWireError)
    assert.equal(server.bodies.length, 0)
    session.close()
  })

  test('a single message says whether it can have left: refused before the body, unknown after it', async () => {
    const dropped = await submission({ dropAt: 'MAIL' })
    const lost = await signIn(dropped.port)
    await assert.rejects(sendOverSmtp(lost, copyFor('ada@example.org')),
      (error: unknown) => error instanceof SmtpError && error.kind === 'transient' && !error.deliveryMayHaveStarted)
    lost.close()

    const silent = await submission({ body: () => null })
    const stalled = await signIn(silent.port, 150)
    await assert.rejects(sendOverSmtp(stalled, copyFor('ada@example.org')),
      (error: unknown) => !(error instanceof SmtpError) || error.deliveryMayHaveStarted)
    stalled.close()

    // An answer nobody can read is silence too: the server has the whole message by then.
    const garbled = await submission({ body: () => 'Ok, queued' })
    const confused = await signIn(garbled.port)
    await assert.rejects(sendOverSmtp(confused, copyFor('ada@example.org')),
      (error: unknown) => error instanceof SmtpError && error.code === null && error.deliveryMayHaveStarted)
    assert.equal(garbled.bodies.length, 1)
    confused.close()
  })

  test('a server that cannot check a sign-in right now has not refused the password', async () => {
    for (const [reply, kind] of [['454 4.7.0 Temporary authentication failure', 'transient'],
      ['535 5.7.8 Authentication failed', 'auth']] as const) {
      const port = await scriptedServer((line, socket) => {
        if (line.startsWith('EHLO')) socket.write('250-mail.example.com\r\n250 AUTH PLAIN\r\n')
        else if (line.startsWith('AUTH')) socket.write(`${reply}\r\n`)
      }, '220 mail.example.com ESMTP\r\n')
      await assert.rejects(signIn(port), (error: unknown) => error instanceof SmtpError && error.kind === kind, reply)
    }
  })

  test('a refusal names its step and the status that agrees with its code', async () => {
    const server = await submission({ mail: () => '451 4.7.0 Try again later' })
    const session = await signIn(server.port)
    const sender = await deliverOverSmtp(session, copyFor('ada@example.org'))
    assert.ok(sender.outcome === 'refused')
    assert.deepEqual({ enhanced: sender.error.enhanced, stage: sender.error.stage }, { enhanced: '4.7.0', stage: 'mail' })
    await assert.rejects(sendOverSmtp(session, copyFor('ada@example.org')),
      (error: unknown) => error instanceof SmtpError && error.stage === 'mail' && error.kind === 'transient')
    closeSmtpSession(session)

    const second = await submission({ rcpt: () => '550 4.2.2 A status that contradicts its code' })
    const other = await signIn(second.port)
    const recipient = await deliverOverSmtp(other, copyFor('ada@example.org'))
    assert.ok(recipient.outcome === 'refused')
    assert.equal(recipient.error.enhanced, null)
    closeSmtpSession(other)
  })

  test('a message that cannot be formed never reaches the wire', async () => {
    const server = await submission()
    const sending = mailboxSendSessionOver(await signIn(server.port), 'news@example.com')
    const email = { messageId: 'nl-1@example.com', subject: 'October news', text: 'Hello' }
    assert.equal((await sending.deliver({ ...email, to: ['not an address'] })).outcome, 'invalid')
    assert.ok(!server.seen.some((line) => line.startsWith('MAIL FROM')))
    assert.deepEqual(await sending.deliver({ ...email, to: ['ada@example.org'] }), { outcome: 'accepted' })
    sending.close()
    assert.match(server.bodies[0] ?? '', /^From: news@example\.com$/m)
  })
})

describe('IMAP client', () => {
  test('IDLE coalesces arrivals and completes DONE before issuing another command', async () => {
    const { port, seen } = await imapServer('change')
    const session = await ImapSession.handshake(await openSocket(port), endpoint('tls'),
      { password: 'fixture', username: 'mail@example.test' }, options)
    let changes = 0
    await session.idle({ signal: new AbortController().signal, durationMs: 1000,
      onChange: async () => { changes += 1; assert.equal(seen.at(-1), 'DONE') } })
    assert.equal(changes, 1)
    assert.equal(seen.filter((line) => line === 'DONE').length, 1)
    session.close()
  })

  test('IDLE timeout exits cleanly without inventing an arrival', async () => {
    const { port } = await imapServer('quiet')
    const session = await ImapSession.handshake(await openSocket(port), endpoint('tls'),
      { password: 'fixture', username: 'mail@example.test' }, options)
    let changes = 0
    await session.idle({ signal: new AbortController().signal, durationMs: 10, onChange: async () => { changes += 1 } })
    assert.equal(changes, 0)
    session.close()
  })

  /**
   * A server that consumes literals **by count**, the way a real IMAP server
   * must. Splitting its input on CRLF instead would tear a literal apart and
   * the test would be measuring the fake, not the client.
   */
  const imapServer = async (idle?: 'change' | 'quiet'): Promise<{ port: number; seen: string[] }> => {
    const seen: string[] = []
    const server = createServer((socket) => {
      // The client destroys its socket on close; the reset that follows is
      // expected and must not surface as an unhandled error.
      socket.on('error', () => undefined)
      socket.write('* OK mail.example.com IMAP4rev1 ready\r\n')
      let buffer = Buffer.alloc(0)
      let literalRemaining = 0
      let completingSelect = false
      let tag = ''

      const pump = (): void => {
        for (;;) {
          if (literalRemaining > 0) {
            if (buffer.byteLength < literalRemaining) return
            seen.push(`LITERAL:${buffer.subarray(0, literalRemaining).toString('utf8')}`)
            buffer = buffer.subarray(literalRemaining)
            literalRemaining = 0
            continue
          }
          const index = buffer.indexOf('\r\n')
          if (index < 0) return
          const line = buffer.subarray(0, index).toString('utf8')
          buffer = buffer.subarray(index + 2)
          seen.push(line)
          // Only the start of a command carries the tag; a continuation line
          // (what follows a literal) must keep the tag already in flight.
          const leadingTag = /^(n\d+)\s/.exec(line)
          if (leadingTag?.[1]) tag = leadingTag[1]

          if (idle && line.endsWith(' IDLE')) {
            socket.write('+ idling\r\n' + (idle === 'change' ? '* 2 EXISTS\r\n* 3 EXISTS\r\n' : ''))
            continue
          }
          if (line === 'DONE') { socket.write(`${tag} OK idle ended\r\n`); continue }
          const literal = /\{(\d+)\}$/.exec(line)
          if (literal) {
            completingSelect = /\sSELECT\s+\{\d+\}$/i.test(line)
            literalRemaining = Number(literal[1])
            socket.write('+ ready\r\n')
            continue
          }
          if (completingSelect) {
            completingSelect = false
            socket.write(`* 25000000 EXISTS\r\n${tag} OK SELECT completed\r\n`)
            continue
          }
          if (/UID SEARCH/i.test(line)) {
            socket.write(`* SEARCH 11 12 13\r\n${tag} OK SEARCH completed\r\n`)
            continue
          }
          if (/UID THREAD/i.test(line)) {
            socket.write(`* THREAD (13 12)\r\n${tag} OK THREAD completed\r\n`)
            continue
          }
          if (/UID FETCH/i.test(line)) {
            const structure = '(("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "QUOTED-PRINTABLE" 12 1 NIL NIL NIL)("APPLICATION" "PDF" ("NAME" "invoice.pdf") NIL NIL "BASE64" 9000000 NIL ("ATTACHMENT" ("FILENAME" "invoice.pdf")) NIL NIL) "MIXED")'
            if (/BODY\.PEEK\[TEXT\]</i.test(line)) {
              const body = 'Body with )\r\nand more\r\n'
              socket.write(
                `* 1 FETCH (UID 13 BODY[TEXT]<0> {${Buffer.byteLength(body)}}\r\n${body})\r\n`
                + `${tag} OK FETCH completed\r\n`,
              )
              continue
            }
            if (/BODY\.PEEK\[1\]</i.test(line)) {
              const body = 'Hello=20world'
              socket.write(
                `* 1 FETCH (UID 13 BODY[1]<0> {${Buffer.byteLength(body)}}\r\n${body})\r\n`
                + `${tag} OK FETCH completed\r\n`,
              )
              continue
            }
            if (/BODYSTRUCTURE/i.test(line) && !/HEADER\.FIELDS/i.test(line)) {
              socket.write(`* 1 FETCH (UID 13 BODYSTRUCTURE ${structure})\r\n${tag} OK FETCH completed\r\n`)
              continue
            }
            if (/BODYSTRUCTURE/i.test(line)) {
              const headers = 'Subject: Ping\r\nFrom: a@b.test\r\nDate: Fri, 1 Jan 1999 00:00:00 +0000\r\nAuto-Submitted: auto-replied\r\n\r\n'
              socket.write(
                `* 1 FETCH (UID 13 INTERNALDATE "12-Oct-2026 21:30:00 +0000" BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)] {${Buffer.byteLength(headers)}}\r\n${headers} BODYSTRUCTURE ${structure})\r\n`
                + `${tag} OK FETCH completed\r\n`,
              )
              continue
            }
            const raw = 'Subject: Ping\r\nFrom: a@b.test\r\n\r\nBody with )\r\nand more\r\n'
            socket.write(
              `* 1 FETCH (UID 13 BODY[] {${Buffer.byteLength(raw)}}\r\n${raw})\r\n`
              + `${tag} OK FETCH completed\r\n`,
            )
            continue
          }
          socket.write(`${tag} OK done\r\n`)
        }
      }

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk])
        pump()
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { port: (server.address() as { port: number }).port, seen }
  }

  test('sends every untrusted value as a counted literal', async () => {
    const { port, seen } = await imapServer()
    const session = await ImapSession.handshake(
      await openSocket(port),
      endpoint('tls'),
      // A password that would break out of a quoted string, and a folder name
      // with a CRLF in it — the injection this design exists to make impossible.
      { password: 'pa"ss\\word', username: 'agent@example.com' },
      { timeoutMs: 2_000 },
    )
    await session.selectFolder('INBOX"\r\nX LOGOUT')
    session.close()

    assert.ok(
      seen.some((line) => line === 'LITERAL:pa"ss\\word'),
      'the password went out as literal bytes, not as a quoted string',
    )
    assert.ok(
      seen.some((line) => line.startsWith('LITERAL:INBOX"')),
      'the folder name went out as literal bytes',
    )
    assert.ok(
      !seen.some((line) => /^X LOGOUT/.test(line)),
      'nothing inside a literal was ever read as a command',
    )
  })

  test('reads a bounded text literal containing the characters that end a response', async () => {
    const { port } = await imapServer()
    const session = await ImapSession.handshake(
      await openSocket(port),
      endpoint('tls'),
      { password: 'x', username: 'agent@example.com' },
      { timeoutMs: 2_000 },
    )
    await session.selectFolder('INBOX')
    const uids = await session.searchUids(['ALL'])
    assert.deepEqual(uids, [13, 12, 11], 'search results come back newest first')

    const body = await session.fetchBodySection(13, 'TEXT', 256 * 1024)
    session.close()
    // The body contains ")" and CRLF, which would have ended the response had
    // the reader been line-based rather than length-prefixed.
    assert.ok(body?.toString('utf8').includes('Body with )'))
    assert.ok(body?.toString('utf8').includes('and more'))
  })

  test('reads trusted arrival and loop headers through bounded IMAP metadata fetch', async () => {
    const { port, seen } = await imapServer()
    const session = await ImapSession.handshake(await openSocket(port), endpoint('tls'),
      { password: 'x', username: 'agent@example.com' }, { timeoutMs: 2_000 })
    const rows = await session.fetchMessages([13])
    session.close()
    assert.equal(rows[0]?.internalDate, '2026-10-12T21:30:00.000Z')
    assert.match(rows[0]!.raw.toString(), /Auto-Submitted: auto-replied/)
    const command = seen.find((line) => /UID FETCH/.test(line)) ?? ''
    assert.match(command, /INTERNALDATE/)
    assert.match(command, /AUTO-SUBMITTED/)
    assert.match(command, /LIST-ID/)
    assert.ok(!/BODY\.PEEK\[\]/.test(command), 'classification never downloads the full message')
  })

  test('uses SELECT EXISTS metadata for a huge mailbox without requesting its UID list', async () => {
    const { port, seen } = await imapServer()
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'), { password: 'x', username: 'agent@example.com' }, { timeoutMs: 2_000 },
    )
    const selected = await session.selectFolder('INBOX')
    session.close()

    assert.equal(selected.messagesVisible, 25_000_000)
    assert.ok(seen.some((line) => /SELECT/.test(line)))
    assert.ok(!seen.some((line) => /UID SEARCH\s+ALL/i.test(line)), 'no mailbox-wide UID list was requested')
    assert.ok(!seen.some((line) => /UID SEARCH/i.test(line)), 'connection metadata does not search at all')
  })

  test('bounds an empty PA search to recent UID windows instead of SEARCH ALL', async () => {
    const requests: ImapPart[][] = []
    const session = {
      searchUids: async (criteria: ImapPart[]) => {
        requests.push(criteria)
        assert.ok(!criteria.includes('ALL'), 'the structural UID range replaces ALL')
        return []
      },
    } as unknown as ImapSession

    const result = await searchMailboxUids(session, ['ALL'], 1_000_001, 50)

    assert.deepEqual(result, { truncated: true, uids: [] })
    assert.equal(requests.length, MAX_MAILBOX_SEARCH_WINDOWS)
    assert.equal(requests[0]?.[0], 'UID 999901:1000000')
    assert.equal(requests.at(-1)?.[0], 'UID 998001:998100')
  })

  test('uses BODYSTRUCTURE and a bounded selected section without reading an attachment', async () => {
    const { port, seen } = await imapServer()
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'), { password: 'x', username: 'agent@example.com' }, { timeoutMs: 2_000 },
    )
    const [header] = await session.fetchMessages([13])
    const text = await session.fetchBodySection(13, '1', 262_144)
    session.close()

    assert.equal(header?.bodyStructure[0]?.contentType, 'text/plain')
    assert.deepEqual(header?.bodyStructure[1], {
      bytes: 9_000_000, charset: null, contentType: 'application/pdf', encoding: 'BASE64',
      filename: 'invoice.pdf', section: '2', textKind: null,
    })
    assert.equal(text?.toString(), 'Hello=20world')
    assert.ok(seen.some((line) => /BODYSTRUCTURE/.test(line)))
    assert.ok(seen.some((line) => /BODY\.PEEK\[1\]<0\.262144>/.test(line)))
    assert.ok(!seen.some((line) => /BODY\.PEEK\[2\]/.test(line)), 'the PDF was never requested')
  })

  test('uses US-ASCII for ASCII THREAD criteria and UTF-8 only for Unicode criteria', async () => {
    const { port, seen } = await imapServer()
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'), { password: 'x', username: 'agent@example.com' }, { timeoutMs: 2_000 },
    )
    assert.deepEqual(await session.threadReferencesUids(['ALL']), [[13, 12]])
    assert.deepEqual(await session.threadReferencesUids(['ALL'], 'UTF-8'), [[13, 12]])
    session.close()
    assert.ok(seen.some((line) => /UID THREAD REFERENCES US-ASCII ALL/.test(line)))
    assert.ok(seen.some((line) => /UID THREAD REFERENCES UTF-8 ALL/.test(line)))
  })
})

describe('the dialer', () => {
  test('refuses loopback and private addresses for both transports', async () => {
    await assert.rejects(
      dialPlain({ host: 'localhost', port: 25 }, { timeoutMs: 500 }),
      /private or local network/,
    )
    await assert.rejects(
      dialTls({ host: '127.0.0.1', port: 993 }, { timeoutMs: 500 }),
      /private or local network/,
    )
    await assert.rejects(
      dialTls({ host: '10.0.0.5', port: 993 }, { timeoutMs: 500 }),
      /private or local network/,
    )
    await assert.rejects(
      dialPlain({ host: '169.254.169.254', port: 25 }, { timeoutMs: 500 }),
      /private or local network/,
    )
  })

  test('refuses a host that resolves to a private address', async () => {
    await assert.rejects(
      dialTls(
        { host: 'mail.example.com', port: 993 },
        { resolveHost: async () => ['192.168.1.10'], timeoutMs: 500 },
      ),
      /private or local network/,
      'rebinding is closed by vetting what DNS returned, not just the name',
    )
  })

  test('refuses an out-of-range port before resolving anything', async () => {
    await assert.rejects(
      dialTls({ host: 'mail.example.com', port: 0 }, { timeoutMs: 500 }),
      /not valid/,
    )
  })
})

describe('the wire', () => {
  test('refuses to carry buffered plaintext across a STARTTLS upgrade', async () => {
    const port = await scriptedServer(() => undefined, 'garbage before TLS\r\n')
    const socket = await openSocket(port)
    const wire = new MailWire(socket, { maxBufferBytes: 1_000, timeoutMs: 1_000 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.throws(
      () => MailWire.reattach(wire, socket),
      MailWireError,
      'data written before the upgrade would otherwise replay as if encrypted',
    )
    wire.close()
  })

  test('stops a server that streams more than the cap', async () => {
    const port = await scriptedServer(() => undefined, 'x'.repeat(4_000))
    const socket = await openSocket(port)
    const wire = new MailWire(socket, { maxBufferBytes: 128, timeoutMs: 1_000 })
    await assert.rejects(wire.readLine(), /more data than allowed/)
    wire.close()
  })

  test('gives up on a server that never answers', async () => {
    const port = await scriptedServer(() => undefined, '')
    const socket = await openSocket(port)
    const wire = new MailWire(socket, { maxBufferBytes: 1_000, timeoutMs: 60 })
    await assert.rejects(wire.readLine(), /did not respond in time/)
    wire.close()
  })
})

describe('a hostile server cannot outgrow a bounded request', () => {
  /**
   * Answers any UID FETCH with many individually-legal untagged responses. Each
   * literal sits under the wire's per-buffer cap, and every literal is moved out
   * of the buffer as it is read, so nothing here is refused by the wire itself —
   * only the per-command budget stops it.
   */
  const floodingServer = async (literals: number, bytes: number): Promise<number> => {
    const server = createServer((socket) => {
      socket.on('error', () => undefined)
      socket.write('* OK ready\r\n')
      let buffer = Buffer.alloc(0)
      let literalRemaining = 0
      let tag = ''
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk])
        for (;;) {
          // LOGIN sends its username and password as synchronizing literals,
          // so the fake has to consume them before the command line completes.
          if (literalRemaining > 0) {
            if (buffer.byteLength < literalRemaining) return
            buffer = buffer.subarray(literalRemaining)
            literalRemaining = 0
            continue
          }
          const index = buffer.indexOf('\r\n')
          if (index < 0) return
          const line = buffer.subarray(0, index).toString('utf8')
          buffer = buffer.subarray(index + 2)
          if (/^n\d+ /.test(line)) tag = line.split(' ')[0] as string
          const literal = /\{(\d+)\}$/.exec(line)
          if (literal) {
            literalRemaining = Number(literal[1])
            socket.write('+ go\r\n')
            continue
          }
          if (/FETCH/i.test(line)) {
            for (let n = 0; n < literals; n += 1) {
              socket.write(`* 1 FETCH (UID 13 BODY[TEXT] {${bytes}}\r\n`)
              socket.write(Buffer.alloc(bytes, 0x61))
              socket.write(')\r\n')
            }
            socket.write(`${tag} OK done\r\n`)
            continue
          }
          socket.write(`${tag} OK done\r\n`)
        }
      })
    })
    servers.push(server)
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    return (server.address() as { port: number }).port
  }

  test('a flood of untagged responses is refused instead of accumulated', async () => {
    const port = await floodingServer(30, 900_000)
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'),
      { password: 'x', username: 'agent@example.com' }, { timeoutMs: 5_000 },
    )
    // 30 x 900_000 is 25.7 MiB for a request bounded at 256 KiB. Before the
    // per-command budget this resolved, returning a 900_000-byte literal.
    await assert.rejects(
      () => session.fetchBodySection(13, 'TEXT', 262_144),
      /too much data/,
    )
    session.close()
  })

  /**
   * The same flood packed into ONE logical response, sent one literal at a time
   * and only continuing once the previous write has flushed. Charging the budget
   * after a whole response was assembled left this open: `readResponse` loops
   * over every `{n}` on the response, so a single FETCH announcing many literals
   * buffered tens of megabytes before any check ran. Because the chain advances
   * only on flush, `sent` records how far the server actually got before the
   * client refused and dropped the socket.
   */
  const multiLiteralServer = async (
    literals: number,
    bytes: number,
  ): Promise<{ port: number; sent: () => number }> => {
    let sent = 0
    const server = createServer((socket) => {
      socket.on('error', () => undefined)
      socket.write('* OK ready\r\n')
      let buffer = Buffer.alloc(0)
      let literalRemaining = 0
      let tag = ''
      const writeLiteral = (index: number): void => {
        if (index >= literals || socket.destroyed) {
          if (!socket.destroyed) socket.write(`)\r\n${tag} OK done\r\n`)
          return
        }
        socket.write(` BODY[${index}] {${bytes}}\r\n`)
        socket.write(Buffer.alloc(bytes, 0x61), (error) => {
          if (error || socket.destroyed) return
          sent += 1
          writeLiteral(index + 1)
        })
      }
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk])
        for (;;) {
          if (literalRemaining > 0) {
            if (buffer.byteLength < literalRemaining) return
            buffer = buffer.subarray(literalRemaining)
            literalRemaining = 0
            continue
          }
          const index = buffer.indexOf('\r\n')
          if (index < 0) return
          const line = buffer.subarray(0, index).toString('utf8')
          buffer = buffer.subarray(index + 2)
          if (/^n\d+ /.test(line)) tag = line.split(' ')[0] as string
          const literal = /\{(\d+)\}$/.exec(line)
          if (literal) {
            literalRemaining = Number(literal[1])
            socket.write('+ go\r\n')
            continue
          }
          if (/FETCH/i.test(line)) {
            socket.write('* 1 FETCH (UID 13')
            writeLiteral(0)
            continue
          }
          socket.write(`${tag} OK done\r\n`)
        }
      })
    })
    servers.push(server)
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    return { port: (server.address() as { port: number }).port, sent: () => sent }
  }

  test('many literals inside one response are refused before they are read', async () => {
    const { port, sent } = await multiLiteralServer(40, 900_000)
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'),
      { password: 'x', username: 'agent@example.com' }, { timeoutMs: 5_000 },
    )
    // 40 x 900_000 is 36 MB inside a single FETCH response.
    await assert.rejects(
      () => session.fetchBodySection(13, 'TEXT', 262_144),
      /too much data/,
    )
    session.close()
    // The refusal must land while the response is still arriving. Charging only
    // the assembled response still rejected, but not before all 36 MB were read.
    assert.ok(sent() < 10, `server flushed ${sent()} of 40 literals before refusal`)
  })

  test('a section larger than the requested bound is refused', async () => {
    const port = await floodingServer(1, 500_000)
    const session = await ImapSession.handshake(
      await openSocket(port), endpoint('tls'),
      { password: 'x', username: 'agent@example.com' }, { timeoutMs: 5_000 },
    )
    await assert.rejects(
      () => session.fetchBodySection(13, 'TEXT', 262_144),
      /more than the requested section/,
    )
    session.close()
  })
})
