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
  const rows = await prisma.emailSenderRule.findMany({
    where: { mailboxId },
    select: { address: true, verdict: true },
  })
  // Code-point order, so the lists read the same whatever the database collation does with `@`.
  const allowed = rows.filter((row) => row.verdict === 'trusted').map((row) => row.address).sort()
  const blocked = rows.filter((row) => row.verdict === 'blocked').map((row) => row.address).sort()
  return { allowed, blocked }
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
  const verdict = input.list === 'allowed' ? 'trusted' : 'blocked'
  await prisma.emailSenderRule.upsert({
    where: { mailboxId_address: { mailboxId: input.mailboxId, address: rule } },
    create: { mailboxId: input.mailboxId, address: rule, verdict },
    update: { verdict },
  })
  return rule
}

export const removeMailboxSender = async (
  prisma: Db, input: { mailboxId: string; list: MailboxSenderList; rule: string },
): Promise<void> => {
  const rule = requireRule(input.rule)
  const verdict = input.list === 'allowed' ? 'trusted' : 'blocked'
  await prisma.emailSenderRule.deleteMany({ where: { mailboxId: input.mailboxId, address: rule, verdict } })
}

/** One indexed read of the rules that could cover a sender: the exact address and each parent domain. */
export const matchMailboxSender = async (
  prisma: Db, input: { mailboxId: string; sender: string },
): Promise<{ allowed: boolean; blocked: boolean }> => {
  const candidates = senderRuleCandidates(input.sender)
  const rows = await prisma.emailSenderRule.findMany({
    where: { mailboxId: input.mailboxId, address: { in: candidates } },
    select: { verdict: true },
  })
  return {
    allowed: rows.some((row) => row.verdict === 'trusted'),
    blocked: rows.some((row) => row.verdict === 'blocked'),
  }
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
  await tx.emailSenderRule.createMany({
    data: rules.map((address) => ({ mailboxId: input.mailboxId, address, verdict: 'trusted' })),
    skipDuplicates: true,
  })
}
