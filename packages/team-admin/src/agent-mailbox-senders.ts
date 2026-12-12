import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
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
  const rows = await prisma.operationReceipt.findMany({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE, scopeId: mailboxId },
    select: { operationKey: true, status: true },
  })
  // Code-point order, so the lists read the same whatever the database collation does with `@`.
  const allowed = rows.filter((row) => row.status === 'trusted').map((row) => row.operationKey).sort()
  const blocked = rows.filter((row) => row.status === 'blocked').map((row) => row.operationKey).sort()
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
  await prisma.operationReceipt.upsert({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
        scopeId: input.mailboxId,
        operationKey: rule,
      },
    },
    create: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
      scopeId: input.mailboxId,
      operationKey: rule,
      status: verdict,
      payload: {},
    },
    update: { status: verdict },
  })
  return rule
}

export const removeMailboxSender = async (
  prisma: Db, input: { mailboxId: string; list: MailboxSenderList; rule: string },
): Promise<void> => {
  const rule = requireRule(input.rule)
  const verdict = input.list === 'allowed' ? 'trusted' : 'blocked'
  await prisma.operationReceipt.deleteMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
      scopeId: input.mailboxId,
      operationKey: rule,
      status: verdict,
    },
  })
}

/** One indexed read of the rules that could cover a sender: the exact address and each parent domain. */
export const matchMailboxSender = async (
  prisma: Db, input: { mailboxId: string; sender: string },
): Promise<{ allowed: boolean; blocked: boolean }> => {
  const candidates = senderRuleCandidates(input.sender)
  const rows = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
      scopeId: input.mailboxId,
      operationKey: { in: candidates },
    },
    select: { status: true },
  })
  return {
    allowed: rows.some((row) => row.status === 'trusted'),
    blocked: rows.some((row) => row.status === 'blocked'),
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
  await tx.operationReceipt.createMany({
    data: rules.map((address) => ({
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SENDER_RULE,
      scopeId: input.mailboxId,
      operationKey: address,
      status: 'trusted',
      payload: {},
    })),
    skipDuplicates: true,
  })
}
