import { Prisma } from '@prisma/client'
import { advanceCashSchedule, cashBusinessDate, FINANCE_CASH_MAX_RESUME_SKIPS, previewCashSchedule,
  FinanceCashScheduledPostingReviewSchema, type FinanceCashCommand, type FinanceCashPostScheduled,
  type FinanceCashRow, type FinanceCashScheduleHistoryRow } from '@nessie/schemas/finance-cash'
import { cashTransferTerms, postCashTransfer } from './transfers.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError } from './values.js'

type ScheduleChange = Extract<FinanceCashCommand, { scheduleId: string }>
const accounts = { account: true, destination: true } as const
type Schedule = Prisma.FinanceCashScheduleGetPayload<{ include: typeof accounts }>
const transferDefaults = (schedule: Schedule) => ({
  destinationId: schedule.destinationId ?? undefined,
  receivedAmount: schedule.receivedAmount?.toFixed(),
  feeAmount: schedule.feeAmount?.toFixed(),
})
type StoredCashScheduleSkip = { date: string; description: string; amount: string }

const parseStoredSkips = (value: unknown): StoredCashScheduleSkip[] => {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is StoredCashScheduleSkip =>
    Boolean(item && typeof item === 'object'
      && typeof (item as Record<string, unknown>).date === 'string'
      && typeof (item as Record<string, unknown>).description === 'string'
      && typeof (item as Record<string, unknown>).amount === 'string'))
}

type Db = Prisma.TransactionClient

async function loadScheduleChange(tx: Db, bookId: string, command: ScheduleChange) {
  const schedule = await tx.financeCashSchedule.findFirst({ where: { id: command.scheduleId, bookId },
    include: accounts })
  if (!schedule) throw new FinanceCashError('not_found')
  const { nextOn, revision } = schedule
  if (!nextOn || dayString(nextOn) !== command.expectedDate || (command.expectedRevision ?? 0) !== revision)
    throw new FinanceCashError('conflict')
  return { ...schedule, nextOn }
}

async function scheduledPostingTerms(tx: Db, bookId: string, schedule: Schedule & { nextOn: Date },
  command: Extract<ScheduleChange, { action: 'postScheduled' }>, today: string) {
  if (schedule.state !== 'active') throw new FinanceCashError('conflict')
  if (command.expectedDate > today) throw new FinanceCashError('invalid')
  const { account, nextOn } = schedule
  if (account.archivedAt) throw new FinanceCashError('account_archived')
  const amount = entryAmount(account.currency, command.correction?.amount ?? schedule.amount.toFixed())
  const description = command.correction?.description ?? schedule.description
  const terms = await cashTransferTerms(tx, bookId, account, nextOn, amount,
    { ...transferDefaults(schedule), ...command.correction })
  return { amount, description, terms }
}

export async function readScheduledPostingReview(tx: Db, bookId: string, command: FinanceCashPostScheduled, now: Date) {
  const schedule = await loadScheduleChange(tx, bookId, command)
  const { account, destination, nextOn } = schedule
  const { amount, description, terms } = await scheduledPostingTerms(tx, bookId, schedule, command,
    cashBusinessDate(now, schedule.timeZone))
  await assertCashPeriodOpen(tx, bookId, account.id, nextOn)
  if (terms) await assertCashPeriodOpen(tx, bookId, terms.destinationId, nextOn)
  const currency = cashCurrency(account.currency)
  return FinanceCashScheduledPostingReviewSchema.parse({
    scheduleId: schedule.id, revision: schedule.revision, dueDate: command.expectedDate, accountId: account.id,
    accountName: account.name, description, money: { currency, amount: terms ? '-' + amount : amount },
    transfer: terms && destination ? {
      accountId: destination.id, accountName: destination.name,
      received: { currency: cashCurrency(destination.currency), amount: terms.receivedAmount ?? amount },
      fee: terms.feeAmount ? { currency, amount: '-' + terms.feeAmount } : null,
    } : null,
  })
}

export async function changeCashSchedule(tx: Db, bookId: string, command: ScheduleChange, now: Date, key: string) {
  // The cash book writer holds the selected team's transaction lock for every lifecycle action.
  const schedule = await loadScheduleChange(tx, bookId, command)
  const { id, nextOn, remaining, state, timeZone, account } = schedule

  const update = async (data: Prisma.FinanceCashScheduleUpdateInput) => {
    await tx.financeCashSchedule.update({ where: { id }, data: { ...data, revision: { increment: 1 } } })
    return id
  }
  if (command.action === 'stopSchedule') return update({ state: 'cancelled', nextOn: null })
  if (command.action === 'pauseSchedule') {
    if (state !== 'active') throw new FinanceCashError('conflict')
    return update({ state: 'paused' })
  }
  const today = cashBusinessDate(now, timeZone)

  if (command.action === 'editSchedule') {
    const start = cashDate(command.date)
    if (start < account.openedOn || (command.endsOn && command.endsOn < command.date)
      || (command.endsOn && command.count)) throw new FinanceCashError('invalid')
    if (command.date !== command.expectedDate && command.expectedDate <= today)
      throw new FinanceCashError('conflict')
    if (start < nextOn) {
      const startDay = dayString(start)
      const [posted, skipped] = await Promise.all([
        tx.financeCashEntry.findFirst({ where: { scheduleId: id, bookedOn: { gte: start } }, select: { id: true } }),
        Promise.resolve(parseStoredSkips(schedule.skips).some((item) => item.date >= startDay)),
      ])
      if (posted || skipped) throw new FinanceCashError('conflict')
    }
    const keepAnchor = command.date === command.expectedDate && command.unit === schedule.unit
    const amount = entryAmount(account.currency, command.amount)
    const terms = await cashTransferTerms(tx, bookId, account, start, amount, {
      destinationId: schedule.destinationId ?? undefined,
      receivedAmount: command.receivedAmount,
      feeAmount: command.feeAmount,
    })
    return update({ amount, description: command.description,
      ...(terms && { receivedAmount: terms.receivedAmount, feeAmount: terms.feeAmount }),
      startsOn: keepAnchor ? schedule.startsOn : start, nextOn: start,
      endsOn: command.endsOn ? cashDate(command.endsOn) : null, remaining: command.count,
      unit: command.unit, interval: command.interval, shortMonth: command.shortMonth, timeZone: command.timeZone })
  }

  const skipped = (date: Date): StoredCashScheduleSkip => ({
    date: dayString(date),
    description: schedule.description,
    amount: schedule.amount.toFixed(),
  })
  const mergeSkips = (additions: readonly StoredCashScheduleSkip[]) => {
    const byDate = new Map(parseStoredSkips(schedule.skips).map((item) => [item.date, item]))
    for (const item of additions) byDate.set(item.date, item)
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
  }
  const move = (next: ReturnType<typeof advanceCashSchedule>, extra?: Prisma.FinanceCashScheduleUpdateInput) =>
    update({ ...next, ...extra, state: next.nextOn ? 'active' : 'completed' })
  if (command.action === 'resumeSchedule') {
    if (state !== 'paused') throw new FinanceCashError('conflict')
    if (command.missed === 'review') return update({ state: 'active' })
    const startOfToday = cashDate(today)
    const missed: StoredCashScheduleSkip[] = []
    let next: ReturnType<typeof advanceCashSchedule> = { nextOn, remaining }
    while (next.nextOn && next.nextOn < startOfToday) {
      if (missed.length === FINANCE_CASH_MAX_RESUME_SKIPS) throw new FinanceCashError('invalid')
      missed.push(skipped(next.nextOn))
      next = advanceCashSchedule(schedule, next.nextOn, next.remaining)
    }
    return move(next, missed.length ? { skips: mergeSkips(missed) } : undefined)
  }
  if (state !== 'active') throw new FinanceCashError('conflict')
  const next = advanceCashSchedule(schedule, nextOn, remaining)
  if (command.action === 'skipSchedule') {
    return move(next, { skips: mergeSkips([skipped(nextOn)]) })
  }
  const { amount, description, terms } = await scheduledPostingTerms(tx, bookId, schedule, command, today)
  let entryId: string
  if (terms) entryId = await postCashTransfer(tx, { bookId, accountId: account.id, bookedOn: nextOn,
    scheduleId: id, amount, description }, terms, key)
  else {
    await assertCashPeriodOpen(tx, bookId, account.id, nextOn)
    const entry = await tx.financeCashEntry.create({ data: { scheduleId: id, bookedOn: nextOn,
      bookId, accountId: account.id, amount, description } })
    entryId = entry.id
  }
  await move(next)
  return entryId
}

function scheduleRow(schedule: Schedule, instant: Date): FinanceCashRow {
  const currency = cashCurrency(schedule.account.currency)
  return { id: schedule.id, title: schedule.description, account: schedule.account.name, accountId: schedule.accountId,
    ...transferDefaults(schedule), transferAccount: schedule.destination?.name,
    destinationCurrency: schedule.destination ? cashCurrency(schedule.destination.currency) : undefined,
    currency, amount: cashAmount(currency, schedule.amount), interval: schedule.interval, unit: schedule.unit,
    nextDate: schedule.nextOn ? dayString(schedule.nextOn) : null, schedule: {
      // The database enforces these values and the response transport checks them again.
      state: schedule.state as NonNullable<FinanceCashRow['schedule']>['state'],
      shortMonth: schedule.shortMonth as NonNullable<FinanceCashRow['schedule']>['shortMonth'],
      today: cashBusinessDate(instant, schedule.timeZone), revision: schedule.revision,
      timeZone: schedule.timeZone, startsOn: dayString(schedule.startsOn),
      endsOn: schedule.endsOn ? dayString(schedule.endsOn) : null, remaining: schedule.remaining,
      nextDates: previewCashSchedule(schedule, schedule.nextOn, schedule.remaining),
    } }
}

export async function readCashSchedules(db: Db, bookId: string, query: {
  scheduleId?: string
  accountId?: string
  search: string
}, page: { skip: number; take: number }) {
  const now = new Date()
  const { scheduleId, accountId, search } = query
  const where = { bookId, id: scheduleId, ...(accountId && { OR: [{ accountId }, { destinationId: accountId }] }),
    description: search ? { contains: search, mode: 'insensitive' as const } : undefined }
  if (!scheduleId) {
    const schedules = await db.financeCashSchedule.findMany({ where, ...page,
      orderBy: [{ nextOn: 'asc' }, { id: 'asc' }], include: accounts })
    return { rows: schedules.map(schedule => scheduleRow(schedule, now)),
      total: await db.financeCashSchedule.count({ where }) }
  }
  const schedule = await db.financeCashSchedule.findFirst({ where, include: accounts })
  if (!schedule) throw new FinanceCashError('not_found')
  const [history, posted] = await Promise.all([
    db.$queryRaw<{ date: Date; title: string; amount: Prisma.Decimal; entryId: string | null }[]>`
      SELECT booked_on AS date, description AS title, amount, id AS "entryId"
      FROM finance_cash_entries WHERE schedule_id = ${schedule.id}::uuid AND book_id = ${bookId}::uuid
      UNION ALL
      SELECT (elem->>'date')::date AS date, elem->>'description' AS title,
        (elem->>'amount')::numeric(21,3) AS amount, NULL AS "entryId"
      FROM finance_cash_schedules s, LATERAL jsonb_array_elements(s.skips) elem
      WHERE s.id = ${schedule.id}::uuid
      ORDER BY date DESC LIMIT ${page.take} OFFSET ${page.skip}`,
    db.financeCashEntry.count({ where: { bookId, scheduleId } }),
  ])
  const skipped = parseStoredSkips(schedule.skips).length
  const currency = cashCurrency(schedule.account.currency)
  const rows: FinanceCashScheduleHistoryRow[] = history.map(item => ({ date: dayString(item.date), title: item.title,
    amount: cashAmount(currency, item.amount), currency, status: item.entryId ? 'posted' : 'skipped', entryId: item.entryId }))
  return { rows: [scheduleRow(schedule, now)], total: 1, scheduleHistory: { rows, total: posted + skipped } }
}
