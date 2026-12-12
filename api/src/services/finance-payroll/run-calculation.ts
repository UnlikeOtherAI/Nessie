import type { PayrollPeriod, PayrollTerm, Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { computePayrollPayment } from '@nessie/schemas/finance-payroll'
import { PayrollApplyRequestSchema, PayrollPreviewSchema } from '@nessie/schemas/finance-payroll-live'
import type { PayrollLine } from '@nessie/schemas/finance-payroll-records'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { commandRules } from './access.js'
import { saveCalculatedPayrollEntry } from './command.js'
import { countryFactsAt, isoDay, withStaffPayroll } from './country-facts.js'
import { entryTerm } from './entries.js'
import { conflict, digest, missing } from './records.js'

async function evaluate(tx: Prisma.TransactionClient, period:PayrollPeriod, term:PayrollTerm, actorId:string) {
  const { country, currency, frequency, employeeId } = term
  if (country === 'GB' && !period.taxPayOn) {
    return { preview: { status: 'unsupported' as const, reason: 'unsupported_pay_date' } }
  }
  const payment = { country,currency,frequency,payDate:isoDay(country === 'GB' ? period.taxPayOn! : period.payOn),startOn:isoDay(period.startOn),
    endOn:isoDay(period.endOn),gross:term.basePay.toFixed() }
  const { form, factIds } = await countryFactsAt(tx,term,payment.payDate)
  const result = computePayrollPayment(payment,form.values)
  if (result.status === 'unsupported') return { preview:result }
  const evidence = { schemaVersion:1, bookId:term.bookId,employeeId,periodId:period.id,version:period.version,actorId,
    termId:term.id,payment,factIds,revision:form.revision,result }
  return { preview:{ ...result,previewToken:digest(evidence) },evidence }
}

export function previewPayroll(db:PrismaClient,actor:AuthorizedActionContext,
  periodId:string,employeeId:string,version:number) {
  return withStaffPayroll(db,actor,employeeId,commandRules.entry,async (tx,{bookId,actorId}) => {
    const period = await tx.payrollPeriod.findFirst({ where:{ bookId,id:periodId } })
    if (!period) return missing()
    if (period.status !== 'draft' || period.version !== version || period.correctsPeriodId) return conflict()
    const termId = await entryTerm(tx,period,employeeId)
    const term = await tx.payrollTerm.findUniqueOrThrow({ where:{ bookId_employeeId_id:{ bookId,
      employeeId,id:termId } } })
    return PayrollPreviewSchema.parse((await evaluate(tx,period,term,actorId)).preview)
  })
}
export function applyPayrollPreview(db:PrismaClient,actor:AuthorizedActionContext,
  periodId:string,employeeId:string,raw:unknown) {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.agentId || actor.actionContext.toolId) {
    throw new FinanceNativeAccessError('person_required')
  }
  const { key,expectedVersion:version,previewToken } = PayrollApplyRequestSchema.parse(raw)
  return saveCalculatedPayrollEntry(db,actor,{ key,periodId,employeeId,version,
    intent:{ previewToken } },async (tx,period,term) => {
    const employee = await tx.payrollEmployee.findFirstOrThrow({ where:{ id:employeeId,
      bookId:period.bookId },select:{uoaSubject:true} })
    if (employee.uoaSubject && employee.uoaSubject === actor.actionContext.uoaIdentity?.subject) throw new FinanceNativeAccessError('authority_denied')
    const { preview,evidence } = await evaluate(tx,period,term,actor.actor.actorId)
    if (preview.status !== 'calculated' || !evidence || preview.previewToken !== previewToken) return conflict()
    const lines: PayrollLine[] = [{ kind:'earning',label:'Gross pay',amount:preview.gross }]
    for (const {kind,code,amount} of preview.components) {
      if (kind !== 'information') lines.push({ kind:kind === 'employer' ? 'employerLiability' : 'deduction',label:code,amount })
    }
    return { lines,sourceReference:preview.policyVersion,rulesVersion:preview.policyVersion,evidence }
  })
}
