import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { type ImapPart } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'

import type { MailboxFollowUpDeps } from '../src/mailbox-send-follow-up.js'

/** One connected mailbox with its people, and what its own mail server holds. */

export const SECRET = 'mailbox-delivery-secret'
export const dbTest = process.env.DATABASE_URL ? test : test.skip

export type MailboxContext = {
  prisma: PrismaClient
  actor: { organizationId: string; teamId: string; userId: string }
  colleague: string
  connectionId: string
}

export type Email = { messageId: string; text: string; to: string[] }

/** What the mailbox's own server holds: its Sent folder and the notices in its inbox. */
export const mailServer = () => {
  const sentFolder: string[] = []
  const notices: { messageId: string; address: string; status: string }[] = []
  let signIns = 0
  const trouble: { append?: Error; connect?: Error } = {}
  let lost = false
  const structure = ['text/plain', 'message/delivery-status', 'text/rfc822-headers'].map((contentType, index) => ({
    bytes: 10, charset: null, contentType, encoding: '7bit', filename: null, section: String(index + 1), textKind: null,
  }))
  let folder = ''
  const session = {
    capabilities: async () => new Set(['IMAP4REV1', 'SPECIAL-USE']),
    run: async (parts: ImapPart[]) => {
      if (lost) throw new Error('the connection is gone')
      const command = parts.map((part) => typeof part === 'string' ? part : part.literal.toString()).join('')
      if (command.startsWith('APPEND ')) {
        lost = trouble.append !== undefined
        if (trouble.append) throw trouble.append
        sentFolder.push(command)
      }
      return { text: 'OK', untagged: command.startsWith('LIST ')
        ? ['* LIST () "/" "INBOX"', '* LIST (\\Sent) "/" "Sent"'].map((text) => ({ text, literals: [] })) : [] }
    },
    selectFolder: async (name: string) => {
      if (lost) throw new Error('the connection is gone')
      folder = name
      return { messagesVisible: notices.length, uidNext: notices.length + 1, uidValidity: 1 }
    },
    searchMessageIdUids: async (id: string) =>
      sentFolder.flatMap((mail, index) => mail.includes(id) ? [index + 1] : []),
    searchUids: async () => folder === 'INBOX' ? notices.map((_, index) => index + 1) : [],
    fetchMessages: async (uids: number[]) => uids.map((uid) => ({
      uid, raw: Buffer.from('Subject: Undelivered\r\nContent-Type: multipart/report; report-type=delivery-status\r\n\r\n'), flags: [], bodyStructure: structure,
      internalDate: '30-Dec-2026 10:00:30 +0000',
    })),
    fetchBodySection: async (uid: number, section: string) => {
      const notice = notices[uid - 1]!
      return Buffer.from(section === '3' ? `Message-ID: <${notice.messageId}>\r\n\r\n`
        : `Reporting-MTA: dns; mx.example.test\r\n\r\nFinal-Recipient: rfc822; ${notice.address}\r\n`
          + `Action: failed\r\nStatus: ${notice.status}\r\nDiagnostic-Code: smtp; 550 No such user\r\n\r\n`)
    },
  }
  const openMailbox: MailboxFollowUpDeps['openMailbox'] = async (_endpoints, work) => {
    signIns += 1
    lost = false
    if (trouble.connect) throw trouble.connect
    await work(session as never)
  }
  return { notices, openMailbox, sentFolder, signIns: () => signIns, trouble }
}

export const withMailbox = async (
  shared: boolean, work: (context: MailboxContext) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `mailbox-delivery-${randomUUID()}` } })
  const [sender, colleague] = await Promise.all(['sender', 'colleague'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  assert.ok(sender && colleague)
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Home' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Home' } })
    for (const person of [sender, colleague]) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    }
    const connection = await prisma.mailboxConnection.create({ data: {
      organizationId: org.id, ...(shared ? { teamId: team.id } : { ownerUserId: sender.id }), label: 'Office',
      address: 'office@example.test', username: 'office@example.test', status: 'active',
      imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls',
      smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls',
      credential: { create: { secretCiphertext:
        sealSecret(SECRET, 'stored-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } },
    } })
    await work({ prisma, actor: { organizationId: org.id, teamId: team.id, userId: sender.id },
      colleague: colleague.id, connectionId: connection.id })
  } finally {
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [sender.id, colleague.id] } } })
    await prisma.$disconnect()
  }
}

export const later = (from: Date, seconds: number): Date => new Date(from.getTime() + seconds * 1_000)
