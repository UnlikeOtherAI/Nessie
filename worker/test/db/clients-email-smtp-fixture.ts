import { connect, createServer, type Socket } from 'node:net'
import { buildOutboundMime, closeSmtpSession, runSmtpHandshake, sendOverSmtp } from '@nessie/agent-mail'
import type { ConnectedMailDeps } from '@nessie/team-admin'

/** Real SMTP framing on a socket; production still uses its vetted DNS/TLS dialer. */
export const withSmtp = async (run: (send: NonNullable<ConnectedMailDeps['sendMailbox']>, received: string[]) => Promise<void>) => {
  const received: string[] = []
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    socket.write('220 mail.example.test ESMTP\r\n')
    let buffer = ''
    let data: string | null = null
    socket.on('data', (chunk) => {
      buffer += chunk.toString()
      for (;;) {
        const end = buffer.indexOf('\r\n')
        if (end < 0) break
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data !== null) {
          if (line === '.') { received.push(data); data = null; socket.write('250 queued\r\n') }
          else data += `${line}\r\n`
        } else if (line.startsWith('EHLO')) socket.write('250-mail.example.test\r\n250 AUTH PLAIN\r\n')
        else if (line.startsWith('AUTH')) socket.write('235 authenticated\r\n')
        else if (line === 'DATA') { data = ''; socket.write('354 continue\r\n') }
        else if (line === 'QUIT') socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const send: NonNullable<ConnectedMailDeps['sendMailbox']> = async (endpoints, mail) => {
    const socket = connect({ host: '127.0.0.1', port: (server.address() as { port: number }).port })
    const session = await runSmtpHandshake(socket, endpoints.smtp,
      { username: endpoints.username, password: endpoints.password },
      { timeoutMs: 2_000, clientName: 'nessie-email-test' })
    try { await sendOverSmtp(session, { from: endpoints.address, recipients: mail.to,
      mime: buildOutboundMime({ ...mail, fromAddress: endpoints.address }) }) }
    finally { closeSmtpSession(session) }
  }
  try { await run(send, received) } finally {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

