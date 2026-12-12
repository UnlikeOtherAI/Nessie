import type { Prisma, PrismaClient } from '@prisma/client'
import { normalizeSenderRule, senderRuleCandidates } from '@nessie/agent-mail'
import { AgentMailboxError } from './agent-mailbox.js'

/**
 * Who may email an agent besides its own team. Team members are always
 * allowed and are never written here — UnlikeOtherAI owns who is in a team,
 * so the inbound screen reads that live. These two lists hold only what a
 * person decided about everybody else: an exact address or a whole `@domain`.
 * A rule is on at most one list; moving it to one removes it from the other.
 */
export type MailboxSenderList = 'allowed' | 'blocked'
export type MailboxSenders = { allowed: string[]; blocked: string[] }

type Db = PrismaClient | Prisma.TransactionClient

export const listMailboxSenders = async (prisma: Db, mailboxId: string): Promise<MailboxSenders> => {
  const [allowed, blocked] = await Promise.all([
    prisma.emailTrustedSender.findMany({ where: { mailboxId }, select: { address: true } }),
    prisma.emailBlockedSender.findMany({ where: { mailboxId }, select: { address: true } }),
  ])
  // Code-point order, so the lists read the same whatever the database collation does with `@`.
  return { allowed: allowed.map((row) => row.address).sort(), blocked: blocked.map((row) => row.address).sort() }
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
  const key = { mailboxId_address: { mailboxId: input.mailboxId, address: rule } }
  if (input.list === 'allowed') {
    await prisma.emailBlockedSender.deleteMany({ where: { mailboxId: input.mailboxId, address: rule } })
    await prisma.emailTrustedSender.upsert({ where: key, create: { mailboxId: input.mailboxId, address: rule },
      update: {} })
  } else {
    await prisma.emailTrustedSender.deleteMany({ where: { mailboxId: input.mailboxId, address: rule } })
    await prisma.emailBlockedSender.upsert({ where: key, create: { mailboxId: input.mailboxId, address: rule },
      update: {} })
  }
  return rule
}

export const removeMailboxSender = async (
  prisma: Db, input: { mailboxId: string; list: MailboxSenderList; rule: string },
): Promise<void> => {
  const rule = requireRule(input.rule)
  const where = { mailboxId: input.mailboxId, address: rule }
  if (input.list === 'allowed') await prisma.emailTrustedSender.deleteMany({ where })
  else await prisma.emailBlockedSender.deleteMany({ where })
}

/** One indexed read of the rules that could cover a sender: the exact address and each parent domain. */
export const matchMailboxSender = async (
  prisma: Db, input: { mailboxId: string; sender: string },
): Promise<{ allowed: boolean; blocked: boolean }> => {
  const candidates = senderRuleCandidates(input.sender)
  const [allowed, blocked] = await Promise.all([
    prisma.emailTrustedSender.count({ where: { mailboxId: input.mailboxId, address: { in: candidates } } }),
    prisma.emailBlockedSender.count({ where: { mailboxId: input.mailboxId, address: { in: candidates } } }),
  ])
  return { allowed: allowed > 0, blocked: blocked > 0 }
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
  const blocked = new Set((await tx.emailBlockedSender.findMany({ where: { mailboxId: input.mailboxId,
    address: { in: rules } }, select: { address: true } })).map((row) => row.address))
  const allowed = rules.filter((rule) => !blocked.has(rule))
  if (allowed.length) await tx.emailTrustedSender.createMany({
    data: allowed.map((address) => ({ mailboxId: input.mailboxId, address })), skipDuplicates: true,
  })
}
