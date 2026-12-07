import type { PayrollPeriod, Prisma } from '@prisma/client'
import { PayrollPaymentCommandSchema, type PayrollCommand, type PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { csvCell } from '../audit-export.js'
import { conflict, digest, invalid, PayrollError, payslip, slipInclude } from './records.js'

type Payment = Extract<PayrollCommand, { action: 'markPaid' }>

const findPayment = (tx: Prisma.TransactionClient, { bookId, id }: PayrollPeriod) =>
  tx.payrollMutation.findFirst({ where: { bookId, resultId: id, action: 'markPaid' },
    select: { command: true } })

export async function validatePayment(tx: Prisma.TransactionClient, period: PayrollPeriod, command: Payment) {
  if (period.status !== 'finalized' || await findPayment(tx, period)) return conflict()
  if (command.paidOn > new Date().toISOString().slice(0, 10)) return invalid()
  const entries = await tx.payrollEntry.findMany({
    where: { bookId: period.bookId, periodId: period.id }, include: slipInclude,
  })
  if (!entries.length || entries.some(entry => entry.slipDigest !== digest(payslip(entry, period)))) {
    throw new PayrollError('integrity')
  }
  return period.id
}

export async function paymentRecord(tx: Prisma.TransactionClient, period: PayrollPeriod, includeReference: boolean) {
  // The receipt applies to the whole run. Department-limited readers never receive its reference.
  if (!includeReference) return null
  const row = await findPayment(tx, period)
  if (!row) return null
  const parsed = PayrollPaymentCommandSchema.safeParse(row.command)
  if (!parsed.success || parsed.data.periodId !== period.id || parsed.data.version !== period.version) {
    throw new PayrollError('integrity')
  }
  const { paidOn, reference } = parsed.data
  return { paidOn, reference }
}

export function paymentCsv(period: PayrollDetail) {
  const rows = period.entries.map(entry => {
    const { employeeNumber, net } = entry
    // Some spreadsheet importers recognise full-width formula prefixes.
    const text = /^[=+@-]/u.test(employeeNumber.normalize('NFKC').trimStart()) ? "'" + employeeNumber : employeeNumber
    return [csvCell(text), net, period.currency].join(',')
  })
  return ['employee_number,net_pay,currency', ...rows].join('\r\n') + '\r\n'
}
