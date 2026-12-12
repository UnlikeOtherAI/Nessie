import type { Prisma } from '@prisma/client'
import type { FinanceCashCommand, FinanceCashQuery, FinanceCashRow } from '@nessie/schemas/finance-cash'
import { loadActiveCashAccount } from './accounts.js'
import { cashAmount, cashCurrency, entryAmount, FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
type TemplateChange = Extract<FinanceCashCommand, { action: 'createTemplate' | 'editTemplate' | 'archiveTemplate' }>
const related = { account: true, destination: true, supplier: true, category: true } as const

export async function changeCashTemplate(tx: Db, bookId: string, command: TemplateChange) {
  const current = command.action === 'createTemplate' ? null : await tx.financeCashTemplate.findFirst({
    where: { bookId, id: command.templateId },
  })
  if (command.action !== 'createTemplate') {
    if (!current) throw new FinanceCashError('not_found')
    if (current.archived || current.revision !== command.expectedRevision) throw new FinanceCashError('conflict')
  }
  if (command.action === 'archiveTemplate') {
    await tx.financeCashTemplate.update({ where: { id: command.templateId },
      data: { archived: true, revision: { increment: 1 } } })
    return command.templateId
  }

  const { name, description, accountId, destinationId, supplierId, categoryId, kind } = command
  const account = await loadActiveCashAccount(tx, bookId, accountId)
  const amount = command.amount === undefined ? null : entryAmount(account.currency, command.amount)
  if (amount !== null && amount.startsWith('-') !== (kind === 'expense')) throw new FinanceCashError('invalid')
  if (kind === 'transfer') {
    if (!destinationId || destinationId === accountId || supplierId || categoryId) throw new FinanceCashError('invalid')
    await loadActiveCashAccount(tx, bookId, destinationId)
  } else if (destinationId) throw new FinanceCashError('invalid')
  if (supplierId && !await tx.financeCashSupplier.findFirst({
    where: { bookId, id: supplierId }, select: { id: true },
  }))
    throw new FinanceCashError('not_found')
  if (categoryId && !await tx.financeCashLabel.findFirst({
    where: { bookId, id: categoryId, group: 'category', archived: false }, select: { id: true },
  })) throw new FinanceCashError('not_found')

  const fields = { name, description, accountId, kind, amount, destinationId: destinationId ?? null,
    supplierId: supplierId ?? null, categoryId: categoryId ?? null }
  const saved = current
    ? await tx.financeCashTemplate.update({
      where: { id: current.id }, data: { ...fields, revision: { increment: 1 } },
    })
    : await tx.financeCashTemplate.create({ data: { ...fields, bookId } })
  return saved.id
}

export async function readCashTemplates(
  db: Db, bookId: string, q: FinanceCashQuery, page: { skip: number; take: number },
) {
  const where = { bookId, id: q.templateId, archived: q.templateId ? undefined : false,
    name: q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined }
  const records = await db.financeCashTemplate.findMany({
    where, ...(q.templateId ? { skip: 0, take: 1 } : page), include: related, orderBy: [{ name: 'asc' }, { id: 'asc' }],
  })
  if (q.templateId && !records.length) throw new FinanceCashError('not_found')
  const rows: FinanceCashRow[] = records.map(record => {
    const currency = cashCurrency(record.account.currency)
    return {
      id: record.id, title: record.name, account: record.account.name, accountId: record.accountId, currency,
      amount: record.amount ? cashAmount(currency, record.amount) : undefined, archived: record.archived,
      destinationId: record.destinationId ?? undefined, transferAccount: record.destination?.name,
      destinationCurrency: record.destination ? cashCurrency(record.destination.currency) : undefined,
      reference: record.category?.name,
      template: { kind: record.kind as NonNullable<FinanceCashRow['template']>['kind'], revision: record.revision,
        description: record.description, supplierId: record.supplierId ?? undefined, supplier: record.supplier?.name,
        categoryId: record.categoryId ?? undefined,
        unavailable: Boolean(record.account.archivedAt || record.destination?.archivedAt || record.category?.archived),
      },
    }
  })
  return { rows, total: await db.financeCashTemplate.count({ where }) }
}
