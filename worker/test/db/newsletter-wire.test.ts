import assert from 'node:assert/strict'
import { connect, createServer, type Socket } from 'node:net'

import { mailboxSendSessionOver, runSmtpHandshake } from '@nessie/agent-mail'
import { verifyNewsletterRecipientToken } from '@nessie/team-admin'

import type { NewsletterSendDeps } from '../../src/control/newsletter/send-batch.js'
import { sendNewsletterBatch } from '../../src/control/newsletter/send-batch.js'
import { NEWSLETTER_SECRET, fakeMailbox, withNewsletter } from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * One batch over real SMTP framing, to a server on a local socket: what a
 * recipient's mail server is actually handed. Production dials through the
 * vetted DNS and TLS path; only the socket is this test's.
 */

type Submission = { seen: string[]; messages: Array<{ to: string; mime: string }> }

const withSubmissionServer = async (
  run: (openSession: NonNullable<NewsletterSendDeps['openSession']>, received: Submission) => Promise<void>,
): Promise<void> => {
  const received: Submission = { messages: [], seen: [] }
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    socket.write('220 mail.acme.test ESMTP\r\n')
    let buffer = ''
    let to = ''
    let data: string[] | null = null
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) break
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data !== null) {
          if (line !== '.') { data.push(line.startsWith('..') ? line.slice(1) : line); continue }
          // Kept with bare line feeds, so a header is a line.
          received.messages.push({ mime: data.join('\n'), to })
          data = null
          socket.write('250 2.0.0 Ok: queued\r\n')
          continue
        }
        received.seen.push(line)
        if (line.startsWith('EHLO')) socket.write('250-mail.acme.test\r\n250 AUTH PLAIN\r\n')
        else if (line.startsWith('AUTH')) socket.write('235 2.7.0 Authentication successful\r\n')
        else if (line.startsWith('RCPT TO')) {
          to = line.slice('RCPT TO:<'.length, -1)
          socket.write(to.startsWith('gone') ? '550 5.1.1 No such user here\r\n' : '250 2.1.5 Ok\r\n')
        } else if (line === 'DATA') { data = []; socket.write('354 Go ahead\r\n') }
        else if (line === 'QUIT') socket.end('221 2.0.0 Bye\r\n')
        else socket.write('250 2.0.0 Ok\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const openSession: NonNullable<NewsletterSendDeps['openSession']> = async (endpoints, options) => {
    const socket = connect({ host: '127.0.0.1', port: (server.address() as { port: number }).port })
    return mailboxSendSessionOver(await runSmtpHandshake(socket, endpoints.smtp,
      { password: endpoints.password, username: endpoints.username },
      { clientName: 'acme.test', timeoutMs: options.timeoutMs }), endpoints.address)
  }
  try {
    await run(openSession, received)
  } finally {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/** The HTML alternative as it was written, before any reader cleans it. */
const htmlOf = (mime: string): string => {
  const part = /Content-Type: text\/html; charset=UTF-8\nContent-Transfer-Encoding: base64\n\n([^-]+)/.exec(mime)
  return Buffer.from(part?.[1] ?? '', 'base64').toString('utf8')
}

runDatabaseTest('each copy carries its own Message-ID, its way out and its footer links, over one session', async () => {
  await withNewsletter(async (fixture) => {
    await withSubmissionServer(async (openSession, received) => {
      const emails = ['ada@example.com', 'gone@example.com', 'zed@example.com']
      const id = await fixture.campaign(emails)
      await sendNewsletterBatch({ ...fixture.deps(fakeMailbox()), openSession }, { campaignId: id },
        { signal: new AbortController().signal })

      // One sign-in with the mailbox's own stored password, three transactions, one reset after the refusal.
      const auth = received.seen.filter((line) => line.startsWith('AUTH PLAIN '))
      assert.equal(auth.length, 1)
      assert.equal(Buffer.from(auth[0]?.slice('AUTH PLAIN '.length) ?? '', 'base64').toString(),
        `\0${fixture.address}\0synthetic-fixture-password`)
      assert.deepEqual(received.seen.filter((line) => line.startsWith('MAIL FROM')),
        Array.from({ length: 3 }, () => `MAIL FROM:<${fixture.address}>`))
      assert.equal(received.seen.filter((line) => line === 'RSET').length, 1)
      assert.deepEqual(received.messages.map((message) => message.to), ['ada@example.com', 'zed@example.com'])

      const rows = await fixture.recipients(id)
      assert.deepEqual([...rows.values()].map((row) => row.state), ['sent', 'bounced', 'sent'])
      const tokens = new Set<string>()
      for (const { mime, to } of received.messages) {
        const row = rows.get(to)
        assert.ok(row)
        const header = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(mime)?.[1]
        assert.equal(header('Message-ID'), `<nl-${row.activeSendAttemptId}@acme.test>`)
        assert.equal(header('From'), `Acme Coffee <${fixture.address}>`)
        assert.equal(header('To'), to)
        assert.equal(header('Subject'), 'October news')
        assert.equal(header('List-Unsubscribe-Post'), 'List-Unsubscribe=One-Click')

        // The one-click address and the mailto a mail app without one writes to.
        const wayOut = new RegExp(String.raw`^<https://api\.nessie\.test/api/newsletter/unsubscribe/([^>]+)>, `
          + String.raw`<mailto:([^?]+)\?subject=unsubscribe>$`)
          .exec(header('List-Unsubscribe') ?? '')
        assert.ok(wayOut, header('List-Unsubscribe'))
        const token = wayOut[1] ?? ''
        assert.equal(wayOut[2], fixture.address)
        assert.equal(verifyNewsletterRecipientToken(token, NEWSLETTER_SECRET), row.id, 'the token names this recipient')
        tokens.add(token)

        // The footer's two ways out are the admin's page; the pixel and the counted link are the API's.
        const html = htmlOf(mime)
        assert.ok(html.includes(`"https://app.nessie.test/newsletter/unsubscribe/${token}"`))
        assert.ok(html.includes(`"https://app.nessie.test/newsletter/unsubscribe/${token}?scope=all"`))
        assert.ok(html.includes(`https://api.nessie.test/api/newsletter/o/${token}.gif`))
        assert.ok(html.includes(`"https://api.nessie.test/api/newsletter/c/${token}/0"`))
        assert.ok(html.includes('1 Roast Street'))
      }
      assert.equal(tokens.size, 2, 'no two people share a link')
    })
  })
})
