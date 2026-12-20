import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_CASH_LABEL_LIMIT, FinanceCashClassificationSnapshotSchema, financeCashSplitConserves,
  type FinanceCashClassificationCommand, type FinanceCashLabelCommand } from '@nessie/schemas/finance-cash-classification'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { cashAmount, cashCurrency, FinanceCashError } from './values.js'
import { recordCashMutation } from './mutation-record.js'
import { financeBookKeyWhere, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

type Db = Prisma.TransactionClient
type Change = { label: FinanceCashLabelCommand } | { entryId: string; classification: FinanceCashClassificationCommand }

async function saveLabel(tx: Db, bookId: string, command: FinanceCashLabelCommand): Promise<string> {
  const { action } = command
  const nameKey = (name: string) => name.normalize('NFKC').toLowerCase()
  const duplicate = (group: string, name: string, id?: string) => tx.financeCashLabel.findFirst({
    where: { bookId, group, nameKey: nameKey(name), id: id && { not: id } }, select: { id: true },
  })
  if (action === 'create') {
    if (await duplicate(command.group, command.name)) throw new FinanceCashError('conflict')
    if (await tx.financeCashLabel.count({ where: { bookId, group: command.group } }) >= FINANCE_CASH_LABEL_LIMIT)
      throw new FinanceCashError('invalid')
    return (await tx.financeCashLabel.create({ data: { bookId, group: command.group, kind: command.kind,
      name: command.name, nameKey: nameKey(command.name) }, select: { id: true } })).id
  }
  const label = await tx.financeCashLabel.findFirst({ where: { bookId, id: command.id } })
  if (!label) throw new FinanceCashError('not_found')
  if (label.revision !== command.expectedRevision) throw new FinanceCashError('conflict')
  if (action === 'rename') {
    if (await duplicate(label.group, command.name, label.id)) throw new FinanceCashError('conflict')
    if (command.name === label.name) return label.id
  } else if (label.archived === (action === 'archive')) return label.id
  await tx.financeCashLabel.update({ where: { id: label.id }, data: { revision: { increment: 1 },
    ...(action === 'rename' ? { name: command.name, nameKey: nameKey(command.name) } : { archived: action === 'archive' }),
  } })
  return label.id
}

export async function saveClassification(
  tx: Db, bookId: string, entryId: string, command: FinanceCashClassificationCommand, actorId: string,
) {
  const entry = await tx.financeCashEntry.findUnique({ where: { bookId_id: { bookId, id: entryId } },
    select: { amount: true, transferKey: true, account: { select: { currency: true } },
      classification: { select: { revision: true } } } })
  if (!entry) throw new FinanceCashError('not_found')
  const revision = entry.classification?.revision ?? 0
  if (revision !== command.expectedRevision) throw new FinanceCashError('conflict')
  const currency = cashCurrency(entry.account.currency)
  if ((entry.transferKey && command.splits.length) || !financeCashSplitConserves(currency,
    cashAmount(currency, entry.amount), command.splits.map(split => split.amount))) throw new FinanceCashError('invalid')

  const previous = revision ? FinanceCashClassificationSnapshotSchema.parse((await tx.financeCashClassificationRevision
    .findUniqueOrThrow({ where: { bookId_entryId_revision: { bookId, entryId, revision } },
      select: { snapshot: true } })).snapshot)
    : { splits: [], tags: [] }
  const labels = await tx.financeCashLabel.findMany({ where: { bookId,
    id: { in: [...command.tagIds, ...command.splits.map(split => split.categoryId)] } } })
  const byId = new Map(labels.map(label => [label.id, label]))
  const splits = command.splits.map(split => {
    const label = byId.get(split.categoryId)
    if (!label || label.group !== 'category') throw new FinanceCashError('not_found')
    const amount = cashAmount(currency, new Prisma.Decimal(split.amount))
    if (label.archived && !previous.splits.some(part => part.categoryId === label.id && part.amount === amount))
      throw new FinanceCashError('conflict')
    return { categoryId: label.id, amount, name: label.name, kind: label.kind }
  })
  const tags = [...command.tagIds].sort().map(id => {
    const label = byId.get(id)
    if (!label || label.group !== 'tag') throw new FinanceCashError('not_found')
    if (label.archived && !previous.tags.some(tag => tag.id === id)) throw new FinanceCashError('conflict')
    return { id, name: label.name }
  })
  // Historical labels are copied when the assignment changes. Renaming a label never rewrites history.
  if (previous.splits.length === splits.length && previous.tags.length === tags.length
    && previous.splits.every((part, index) => part.categoryId === splits[index]?.categoryId
      && part.amount === splits[index]?.amount)
    && previous.tags.every((tag, index) => tag.id === tags[index]?.id)) return entryId
  const snapshot = FinanceCashClassificationSnapshotSchema.parse({ splits, tags })
  const next = { revision: revision + 1,
    categoryIds: splits.map(part => part.categoryId), tagIds: tags.map(tag => tag.id) }
  await tx.financeCashClassification.upsert({ where: { bookId_entryId: { bookId, entryId } },
    create: { bookId, entryId, ...next }, update: next })
  await tx.financeCashClassificationRevision.create({
    data: { bookId, entryId, revision: next.revision, snapshot, actorId },
  })
  return entryId
}

export async function saveCashClassificationChange(db: PrismaClient, actor: AuthorizedActionContext,
  key: string, change: Change, entityRef?: FinanceEntityRef) {
  const access = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' },
    undefined, { pairedPreparation: true })
  const { organizationId, teamId, sponsorUserId: actorId } = access
  const identity = { organizationId, teamId }
  const inputHash = createHash('sha256').update('cash-classification:').update(JSON.stringify(change)).digest('hex')
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId}, 0))`
      await access.lockForCommit(tx)
      await access.consume(tx)
      const resolved = await resolveFinanceEntityKey(tx, identity, entityRef?.entityId ?? entityRef?.entityKey)
      const bookWhere = financeBookKeyWhere({ ...identity, entityKey: resolved.entityKey })
      const book = 'label' in change && change.label.action === 'create'
        ? await tx.financeCashBook.upsert({ where: bookWhere,
          create: { ...identity, entityKey: resolved.entityKey, entityId: resolved.entityId },
          update: {}, select: { id: true } })
        : await tx.financeCashBook.findUnique({ where: bookWhere, select: { id: true } })
      if (!book) throw new FinanceCashError('not_found')
      const bookId = book.id
      const existing = await tx.financeCashMutation.findUnique({ where: { bookId_key: { bookId, key } } })
      if (existing && (existing.actorId !== actorId || existing.inputHash !== inputHash)) throw new FinanceCashError('conflict')
      const resultId = existing?.resultId ?? ('label' in change ? await saveLabel(tx, bookId, change.label)
        : await saveClassification(tx, bookId, change.entryId, change.classification, actorId))
      if (!existing) await recordCashMutation(tx, { bookId, key, actorId, inputHash, resultId },
        'label' in change ? 'label.' + change.label.action : 'classification.save',
        { kind: 'label' in change ? 'label' : 'entry', id: resultId })
      await access.consume(tx)
      return { key, resultId }
    }, { timeout: 30000 })
  } finally { await access.recheckDelivery(db) }
}
