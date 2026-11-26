import { Prisma } from '@prisma/client'
import { advanceCashSchedule, cashBusinessDate, FINANCE_CASH_MAX_RESUME_SKIPS, previewCashSchedule,
  type FinanceCashCommand, type FinanceCashRow, type FinanceCashScheduleHistoryRow } from '@nessie/schemas/finance-cash'
import { assertCashPeriodOpen } from './bank-period.js'
import { cashAmount, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError } from './values.js'

type ScheduleChange = Extract<FinanceCashCommand, { scheduleId: string }>
type Schedule = Prisma.FinanceCashScheduleGetPayload<{ include: { account: true } }>
type Db = Prisma.TransactionClient

export async function changeCashSchedule(tx: Db, bookId: string, command: ScheduleChange, now: Date) {
  // The cash book writer holds the selected team's transaction lock for every lifecycle action.
  const schedule = await tx.financeCashSchedule.findFirst({ where: { id: command.scheduleId, bookId },
    include: { account: true } })
  if (!schedule) throw new FinanceCashError('not_found')
  const { id, nextOn, remaining, state, timeZone, revision, account } = schedule
  if (!nextOn || dayString(nextOn) !== command.expectedDate || (command.expectedRevision ?? 0) !== revision)
    throw new FinanceCashError('conflict')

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
      const [posted, skipped] = await Promise.all([
        tx.financeCashEntry.findFirst({ where: { scheduleId: id, bookedOn: { gte: start } }, select: { id: true } }),
        tx.financeCashScheduleSkip.findFirst({
          where: { scheduleId: id, date: { gte: start } }, select: { date: true },
        }),
      ])
      if (posted || skipped) throw new FinanceCashError('conflict')
    }
    const keepAnchor = command.date === command.expectedDate && command.unit === schedule.unit
    return update({ amount: entryAmount(account.currency, command.amount), description: command.description,
      startsOn: keepAnchor ? schedule.startsOn : start, nextOn: start,
      endsOn: command.endsOn ? cashDate(command.endsOn) : null, remaining: command.count,
      unit: command.unit, interval: command.interval, shortMonth: command.shortMonth, timeZone: command.timeZone })
  }

  const skipped = (date: Date) => ({ scheduleId: id, date, description: schedule.description, amount: schedule.amount })
  const move = (next: ReturnType<typeof advanceCashSchedule>) =>
    update({ ...next, state: next.nextOn ? 'active' : 'completed' })
  if (command.action === 'resumeSchedule') {
    if (state !== 'paused') throw new FinanceCashError('conflict')
    if (command.missed === 'review') return update({ state: 'active' })
    const startOfToday = cashDate(today)
    const missed: Prisma.FinanceCashScheduleSkipCreateManyInput[] = []
    let next: ReturnType<typeof advanceCashSchedule> = { nextOn, remaining }
    while (next.nextOn && next.nextOn < startOfToday) {
      if (missed.length === FINANCE_CASH_MAX_RESUME_SKIPS) throw new FinanceCashError('invalid')
      missed.push(skipped(next.nextOn))
      next = advanceCashSchedule(schedule, next.nextOn, next.remaining)
    }
    if (missed.length) await tx.financeCashScheduleSkip.createMany({ data: missed })
    return move(next)
  }
  if (state !== 'active') throw new FinanceCashError('conflict')
  const next = advanceCashSchedule(schedule, nextOn, remaining)
  if (command.action === 'skipSchedule') {
    await tx.financeCashScheduleSkip.create({ data: skipped(nextOn) })
    return move(next)
  }
  if (command.expectedDate > today) throw new FinanceCashError('invalid')
  if (account.archivedAt) throw new FinanceCashError('account_archived')
  await assertCashPeriodOpen(tx, bookId, account.id, nextOn)
  const amount = command.correction ? entryAmount(account.currency, command.correction.amount) : schedule.amount
  const entry = await tx.financeCashEntry.create({ data: { scheduleId: id, bookedOn: nextOn,
    bookId, accountId: account.id, amount, description: command.correction?.description ?? schedule.description } })
  await move(next)
  return entry.id
}

function scheduleRow(schedule: Schedule, instant: Date): FinanceCashRow {
  const currency = cashCurrency(schedule.account.currency)
  return { id: schedule.id, title: schedule.description, account: schedule.account.name, accountId: schedule.accountId,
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
  const where = { bookId, id: scheduleId, accountId,
    description: search ? { contains: search, mode: 'insensitive' as const } : undefined }
  if (!scheduleId) {
    const schedules = await db.financeCashSchedule.findMany({ where, ...page,
      orderBy: [{ nextOn: 'asc' }, { id: 'asc' }], include: { account: true } })
    return { rows: schedules.map(schedule => scheduleRow(schedule, now)),
      total: await db.financeCashSchedule.count({ where }) }
  }
  const schedule = await db.financeCashSchedule.findFirst({ where, include: { account: true } })
  if (!schedule) throw new FinanceCashError('not_found')
  const [history, posted, skipped] = await Promise.all([
    db.$queryRaw<{ date: Date; title: string; amount: Prisma.Decimal; entryId: string | null }[]>`
      SELECT booked_on AS date, description AS title, amount, id AS "entryId"
      FROM finance_cash_entries WHERE schedule_id = ${schedule.id}::uuid AND book_id = ${bookId}::uuid
      UNION ALL
      SELECT date, description AS title, amount, NULL AS "entryId"
      FROM finance_cash_schedule_skips WHERE schedule_id = ${schedule.id}::uuid
      ORDER BY date DESC LIMIT ${page.take} OFFSET ${page.skip}`,
    db.financeCashEntry.count({ where: { bookId, scheduleId } }),
    db.financeCashScheduleSkip.count({ where: { scheduleId } }),
  ])
  const currency = cashCurrency(schedule.account.currency)
  const rows: FinanceCashScheduleHistoryRow[] = history.map(item => ({ date: dayString(item.date), title: item.title,
    amount: cashAmount(currency, item.amount), currency, status: item.entryId ? 'posted' : 'skipped', entryId: item.entryId }))
  return { rows: [scheduleRow(schedule, now)], total: 1, scheduleHistory: { rows, total: posted + skipped } }
}
