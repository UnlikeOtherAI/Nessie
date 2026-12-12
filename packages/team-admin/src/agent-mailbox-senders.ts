import type { Prisma, PrismaClient } from '@prisma/client'
import { normalizeSenderRule, senderRuleCandidates } from '@nessie/agent-mail'
import { AgentMailboxError } from './agent-mailbox.js'

/**
 * Who may email an agent besides its own team. Team members are always
 * allowed and are never written here â€” UnlikeOtherAI owns who is in a team,
 * so the inbound screen reads that live. These two lists hold only what a
 * person decided about everybody else: an exact address or a whole `@domain`.
 * A rule is on at most one list; moving it to one removes it from the other.
 */
export type MailboxSenderList = 'allowed' | 'blocked'
export type MailboxSenders = { allowed: string[]; blocked: string[] }

type Db = PrismaClient | Prisma.TransactionClient

export const listMailboxSenders = async (prisma: Db, mailboxId: string): Promise<MailboxSenders> => {
  // Bare addresses and @domains cannot contain line breaks. Returning two
  // strings avoids building one Prisma result object per correspondent.
  const [lists] = await prisma.$queryRaw<Array<{ allowed: string | null; blocked: string | null }>>`
    SELECT string_agg(address, chr(10)) FILTER (WHERE NOT blocked) AS allowed,
           string_agg(address, chr(10)) FILTER (WHERE blocked) AS blocked
    FROM email_sender_rules WHERE mailbox_id = ${mailboxId}::uuid
  `
  if (!lists) throw new Error('Sender list aggregation returned no row')
  // Keep code-point ordering independent of the database collation.
  return { allowed: lists.allowed?.split('\n').sort() ?? [], blocked: lists.blocked?.split('\n').sort() ?? [] }
}

const requireRule = (raw: string): string => {
  const rule = normalizeSenderRule(raw)
  if (!rule) throw new AgentMailboxError('invalid_sender', 'Enter an email address, or @ and a domain.')
  return rule
}

export const addMailboxSender = async (
  prisma: Db, input: { mailboxId: string; list: MailboxSenderList; rule: string },
): Promise<string> => {
  const rule = requireRule(input.rule)
  const key = { mailboxId: input.mailboxId, address: rule }
  const blocked = input.list === 'blocked'
  await prisma.emailSenderRule.upsert({
    where: { mailboxId_address: key }, create: { ...key, blocked }, update: { blocked },
  })
  return rule
}

export const removeMailboxSender = async (
  prisma: Db, input: { mailboxId: string; list: MailboxSenderList; rule: string },
): Promise<void> => {
  const rule = requireRule(input.rule)
  await prisma.emailSenderRule.deleteMany({
    where: { mailboxId: input.mailboxId, address: rule, blocked: input.list === 'blocked' },
  })
}

/** One indexed read of the rules that could cover a sender: the exact address and each parent domain. */
export const matchMailboxSender = async (
  prisma: Db, input: { mailboxId: string; sender: string },
): Promise<{ allowed: boolean; blocked: boolean }> => {
  const candidates = senderRuleCandidates(input.sender)
  const matches = await prisma.emailSenderRule.findMany({
    where: { mailboxId: input.mailboxId, address: { in: candidates } }, select: { blocked: true },
  })
  return { allowed: matches.some((row) => !row.blocked), blocked: matches.some((row) => row.blocked) }
}

/**
 * The people an approved agent email went to may answer it. A person reviewed
 * and sent that exact message, which is the instruction to correspond with
 * them; a blocked sender stays blocked.
 */
export const allowMailboxCorrespondents = async (
  tx: Prisma.TransactionClient, input: { mailboxId: string; recipients: readonly string[] },
): Promise<void> => {
  const rules = [...new Set(input.recipients.map((address) => normalizeSenderRule(address))
    .filter((rule): rule is string => Boolean(rule) && !rule!.startsWith('@')))]
  if (!rules.length) return
  // The primary key also covers blocks, including one committed during this send.
  await tx.emailSenderRule.createMany({
    data: rules.map((address) => ({ mailboxId: input.mailboxId, address, blocked: false })),
    skipDuplicates: true,
  })
}
