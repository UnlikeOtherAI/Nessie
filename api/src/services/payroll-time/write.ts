import type { PrismaClient } from '@prisma/client'
import type { TimeCommand } from '@nessie/schemas/finance-payroll-time'
import { lockPayrollBook } from '../finance-payroll/book-lock.js'
import { conflict, digest, invalid, missing } from '../finance-payroll/records.js'
import { latestDays, nextDay, recordDay, type Tx } from './days.js'
import { prepareTime } from './preparation.js'
import { includesTimeDay, periodTimeTerms } from './scope.js'
import { requireUnrestrictedPayroll } from '../payroll-setup/approvals.js'
import type { TimeViewer } from './read.js'

type TimeWriter = TimeViewer & { actorId: string; check(tx: Tx): Promise<void> }
export function writeTime(db: PrismaClient, viewer: TimeWriter, key: string, command: TimeCommand) {
  return db.$transaction(
    async (tx) => {
      const { scope, subject, actorId } = viewer,
        { periodId, employeeId } = command
      await lockPayrollBook(tx, scope)
      await viewer.check(tx)
      if (subject === undefined) await requireUnrestrictedPayroll(tx, scope, actorId)
      const period = await tx.payrollPeriod.findFirst({ where: { book: scope, id: periodId } })
      if (!period?.employerId) return missing()
      const { bookId } = period
      const owns = subject !== undefined
      const employee = await tx.payrollEmployee.findFirst({
        where: {
          AND: [
            viewer.employees ?? {},
            {
              bookId,
              employerId: period.employerId,
              id: employeeId,
              ...(owns && { uoaSubject: subject, terms: { some: { supersededAt: null, timeRates: { some: {} } } } }),
            },
          ],
        },
        select: { id: true, employerId: true, terms: {
          where: { supersededAt: null },
          orderBy: { effectiveOn: 'desc' },
          select: { id: true, effectiveOn: true, departmentId: true,
            currency: true, timeRates: { select: { termId: true } } },
        } },
      })
      if (!employee) return missing()
      const terms = periodTimeTerms(employee, period, null, owns)
      if (!terms.length) return missing()
      if (
        owns
          ? !['hours', 'confirm'].includes(command.action)
          : !viewer.manager || ['hours', 'confirm'].includes(command.action)
      )
        return invalid()
      const where = { bookId_key: { bookId, key } },
        inputHash = digest({ owns, command })
      const existing = await tx.payrollMutation.findUnique({ where })
      if (existing) {
        if (existing.actorId !== actorId || existing.inputHash !== inputHash) return conflict()
        return { key, id: existing.resultId }
      }
      if (period.version !== command.version || period.status !== 'draft' || period.correctsPeriodId)
        return conflict()
      let id = employeeId
      if (command.action === 'day' || command.action === 'hours') {
        id = (
          await recordDay(tx, period, employeeId, {
            actorId,
            date: command.date,
            hours: command.hours,
            leave: command.action === 'day' ? command.leave : undefined,
            source: { kind: owns ? 'employee' : 'manager' },
          })
        ).id
      } else if (command.action === 'rates') {
        const term = terms.find(t => t.id === command.termId)
        if (!term || (await tx.payrollTimeRate.findUnique({ where: { termId: term.id } }))) return conflict()
        await tx.payrollTimeRate.create({
          data: { termId: term.id, bookId, employeeId, rates: command.rates },
        })
        id = term.id
      } else if (command.action === 'confirm') {
        const days = await latestDays(tx, { bookId, periodId, employeeId })
        const pending = days.filter((d) => d.state === 'entered' && includesTimeDay(terms, d))
        if (!pending.length) return conflict()
        for (const day of pending) id = (await nextDay(tx, day, 'confirmed', actorId)).id
      } else {
        id = await prepareTime(tx, period, employeeId, actorId)
      }
      if (command.action !== 'prepare')
        await tx.payrollPeriod.update({ where: { id: periodId }, data: { version: { increment: 1 } } })
      await tx.payrollMutation.create({
        data: {
          bookId,
          key,
          actorId,
          inputHash,
          resultId: id,
          action: 'time_' + command.action,
          command: { employeeId, periodId, version: command.version },
        },
      })
      await viewer.check(tx)
      return { key, id }
    },
    { isolationLevel: 'ReadCommitted', timeout: 15000 },
  )
}
