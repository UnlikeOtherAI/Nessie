import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { PrismaClient } from '@prisma/client'
import { buildOutboundMime, closeSmtpSession, runSmtpHandshake, sendOverSmtp, type sendFromMailbox } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

export const journeyRecipient = 'recipient@finance.fixture.invalid'
const sender = 'accounts@finance.fixture.invalid'
const hostname = 'mail.finance.fixture.invalid'

/** Connect the real SMTP handshake to a single local sink. There is no DNS lookup or remote socket. */
export const openFinanceJourneyMailbox = async (input: {
  prisma: PrismaClient; organizationId: string; teamId: string; localPath: string; encryption: EncryptionKeyRingInput
}) => {
  const password = randomBytes(32).toString('base64url')
  const auth = 'AUTH PLAIN ' + Buffer.from('\0' + sender + '\0' + password).toString('base64')
  const sockets = new Set<Socket>()
  let captured = 0
  let dropNext = false
  const server = createServer(socket => {
    sockets.add(socket)
    const lines = createInterface({ input: socket, crlfDelay: Infinity })
    socket.on('error', () => socket.destroy())
    lines.on('error', () => socket.destroy())
    socket.once('close', () => { lines.close(); sockets.delete(socket) })
    socket.setTimeout(10_000, () => socket.destroy())
    socket.write('220 ' + hostname + ' ESMTP\r\n')
    let authenticated = false
    let envelope = ''
    let data: string[] | null = null
    let dataLength = 0
    lines.on('line', line => {
      if (data) {
        if (line === '.') {
          const mime = data.join('\r\n') + '\r\n'
          data = null
          envelope = ''
          const receipt = 'finance-' + randomUUID()
          void writeFile(join(input.localPath, receipt + '.eml'), mime, { flag: 'wx' })
            .then(() => {
              captured++
              if (dropNext) { dropNext = false; socket.destroy(); return }
              socket.write('250 2.0.0 Queued as ' + receipt + '\r\n')
            },
              () => { socket.write('451 4.3.0 Local capture unavailable\r\n') })
          return
        }
        dataLength += Buffer.byteLength(line, 'utf8') + 2
        if (dataLength > 9 * 1024 * 1024) { socket.destroy(); return }
        data.push(line.startsWith('..') ? line.slice(1) : line)
        return
      }
      if (line.startsWith('EHLO ')) socket.write('250-' + hostname + '\r\n250 AUTH PLAIN\r\n')
      else if (line === auth) { authenticated = true; socket.write('235 2.7.0 Authenticated\r\n') }
      else if (line === 'MAIL FROM:<' + sender + '>' && authenticated) {
        envelope = 'sender'; socket.write('250 2.1.0 OK\r\n')
      } else if (line === 'RCPT TO:<' + journeyRecipient + '>' && envelope === 'sender') {
        envelope = 'recipient'; socket.write('250 2.1.5 OK\r\n')
      } else if (line === 'DATA' && envelope === 'recipient') {
        data = []; dataLength = 0; socket.write('354 End data with <CRLF>.<CRLF>\r\n')
      } else if (line === 'QUIT') socket.end('221 2.0.0 Bye\r\n')
      else socket.write('550 5.7.1 Outside the fixture envelope\r\n')
    })
  })
  await new Promise<void>((ready, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', ready)
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const close = async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
  try {
    // Store a synthetic active team mailbox through the normal encrypted credential format.
    const connection = await input.prisma.mailboxConnection.create({ data: {
      organizationId: input.organizationId, teamId: input.teamId, label: 'Local Finance SMTP sink',
      address: sender, username: sender, imapHost: hostname, imapPort: 993,
      smtpHost: hostname, smtpPort: address.port, smtpSecurity: 'tls',
    } })
    await input.prisma.mailboxConnectionCredential.create({ data: { connectionId: connection.id,
      secretCiphertext: sealSecret(input.encryption, password, AT_REST_SECRET_PURPOSE.mailboxCredential) } })
    const sendMailbox: typeof sendFromMailbox = async (endpoints, email, options) => {
      assert.equal(endpoints.smtp.host, hostname)
      assert.equal(endpoints.smtp.port, address.port)
      assert.equal(endpoints.address, sender)
      assert.deepEqual(email.to, [journeyRecipient])
      assert.equal((email.cc?.length ?? 0) + (email.bcc?.length ?? 0), 0)
      const mime = buildOutboundMime({ ...email, fromAddress: sender })
      const socket = await new Promise<Socket>((ready, reject) => {
        const client = connect(address.port, '127.0.0.1')
        client.once('connect', () => ready(client))
        client.once('error', reject)
      })
      try {
        const session = await runSmtpHandshake(socket, endpoints.smtp,
          { username: endpoints.username, password: endpoints.password }, { ...options, clientName: hostname })
        try {
          // Forward the real final SMTP reply observer supplied by the production delivery composition.
          await sendOverSmtp(session, { from: sender, recipients: email.to, mime }, options)
        } finally { closeSmtpSession(session) }
      } finally { socket.destroy() }
    }
    return { mail: { encryptionSecret: input.encryption, sendMailbox }, sender, close,
      captured: () => captured, dropNextReply: () => { dropNext = true } }
  } catch (error) {
    await close()
    throw error
  }
}
