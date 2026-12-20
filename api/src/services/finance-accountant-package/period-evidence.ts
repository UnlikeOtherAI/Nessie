import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { lockFinanceCashBook, prepareCashActions } from '../finance-cash/command-book.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'
import { FinanceCashError } from '../finance-cash/values.js'
import { retainTicketBytes } from '../finance-native-legal/custody.js'
import { readRetainedTicket } from './retained-ticket.js'

/** An uploaded ticket original remains governed by that ticket even after an accountant links it to a month. */
export async function linkPeriodEvidence(db: PrismaClient, files: FileService, actor: AuthorizedActionContext,
  month: string, attachmentId: string, ticketId: string, entityRef?: FinanceEntityRef) {
  const accesses = await prepareCashActions(db, actor, ['view', 'create'])
  const { organizationId, teamId } = accesses[0]!
  const scope = { organizationId, teamId }
  return db.$transaction(async tx => {
    await lockFinanceCashBook(tx, scope)
    for (const access of accesses) await access.lockForCommit(tx)
    for (const access of accesses) await access.consume(tx)
    const resolved = await resolveFinanceEntityKey(tx, scope, entityRef?.entityId ?? entityRef?.entityKey)
    const bookScope = { ...scope, entityKey: resolved.entityKey }
    const book = await tx.financeCashBook.upsert({ where: financeBookKeyWhere(bookScope), update: {},
      create: bookScope, select: { id: true } })
    const where = { bookId: book.id, month }
    const ref = { attachmentId, source: { kind: 'ticket' as const, id: ticketId } }
    await retainTicketBytes({ tx, actor, ...scope }, files, ref)
    await tx.financePeriodEvidence.upsert({ where: { bookId_month_attachmentId: { ...where, attachmentId } },
      create: { ...where, attachmentId }, update: {} })
    for (const access of accesses) await access.consume(tx)
    return { ...scope, month, attachmentId }
  }, { timeout: 30000 })
}

export type PeriodOriginal = { source: 'period'; id: string; attachmentId: string; filename: string; mime: string; bytes: Buffer }
export async function collectPeriodFiles(db: PrismaClient, actor: AuthorizedActionContext, month: string,
  stageOriginal: (original: PeriodOriginal) => Promise<void>,
  target?: { bookId?: string | null; entityRef?: FinanceEntityRef }) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  let bookId = target?.bookId
  if (bookId === undefined) {
    const ref = target?.entityRef?.entityId ?? target?.entityRef?.entityKey
    const resolved = await resolveFinanceEntityKey(db, scope, ref)
    const book = await db.financeCashBook.findUnique({
      where: financeBookKeyWhere({ ...scope, entityKey: resolved.entityKey }),
      select: { id: true },
    })
    bookId = book?.id ?? null
  }
  const links = bookId
    ? await db.financePeriodEvidence.findMany({ where: { bookId, month }, orderBy: { attachmentId: 'asc' },
      select: { attachmentId: true, retained: { select: { holderId: true, sha256: true } } } })
    : []
  const checks: Array<() => Promise<unknown>> = []
  let unavailable = false
  for (const link of links) {
    let read: Awaited<ReturnType<typeof readRetainedTicket>>
    try {
      read = await readRetainedTicket(db, actor, scope, link.attachmentId, link.retained.holderId,
        true, link.retained.sha256)
      if (!read.file) throw new FinanceCashError('not_found')
    } catch {
      unavailable = true
      continue
    }
    await stageOriginal({ ...read.file, source: 'period', id: link.attachmentId })
    checks.push(read.recheck)
  }
  return { unavailable, recheck: async () => { for (const check of checks) await check() } }
}
