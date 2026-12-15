import { Prisma, type PayrollTerm, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { payrollPolicy } from '@nessie/schemas/finance-payroll'
import { PayrollCountryFactsSchema, PayrollCountryFactsWriteSchema, type PayrollFactValues } from '@nessie/schemas/finance-payroll-live'
import { FinanceNativeAccessError, prepareFinanceNativeAccess } from '../finance-native-access.js'
import { requireUnrestrictedPayroll } from '../payroll-setup/approvals.js'
import { payrollRules } from './access.js'
import { lockPayrollBook } from './book-lock.js'
import { conflict, digest, invalid, missing } from './records.js'

type Tx = Prisma.TransactionClient
export const isoDay = (d: Date) => d.toISOString().slice(0,10)
type Scope = { bookId:string; actorId:string; employeeId:string }
export async function withStaffPayroll<T>(db: PrismaClient, actor: AuthorizedActionContext,
  employeeId:string, rules: readonly (keyof typeof payrollRules)[], work:(tx:Tx,scope:Scope)=>Promise<T>) {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.agentId || actor.actionContext.toolId) {
    throw new FinanceNativeAccessError('person_required')
  }
  const admissions = await Promise.all(rules.map(k => prepareFinanceNativeAccess(db,actor,payrollRules[k])))
  const first = admissions[0]!
  try {
    return await db.$transaction(async tx => {
      await lockPayrollBook(tx,first)
      await requireUnrestrictedPayroll(tx,first,first.sponsorUserId)
      for (const grant of admissions) await grant.lockForCommit(tx)
      for (const grant of admissions) await grant.consume(tx)
      const employee = await tx.payrollEmployee.findFirst({ where:{ id:employeeId,
        book:{ organizationId:first.organizationId,teamId:first.teamId } },select:{ bookId:true,uoaSubject:true } })
      if (!employee) return missing()
      // Self-service has a separate identity assurance boundary.
      if (employee.uoaSubject && employee.uoaSubject === actor.actionContext.uoaIdentity?.subject) {
        throw new FinanceNativeAccessError('authority_denied')
      }
      const result = await work(tx,{ bookId:employee.bookId, employeeId, actorId:first.sponsorUserId })
      for (const grant of admissions) await grant.consume(tx)
      return result
    },{ timeout:15000 })
  } finally {
    for (const grant of admissions) await grant.recheckDelivery(db)
    await requireUnrestrictedPayroll(db,first,first.sponsorUserId)
  }
}

type Row = { seq:bigint; key:string; value:PayrollFactValues[string]; effective:Date; source:string }
export async function countryFactsAt(tx: Tx, term: PayrollTerm, asOf: string) {
  const { country,bookId,employeeId } = term
  const policy = payrollPolicy(country,asOf)
  const fields = policy?.fields ?? []
  const rows = policy ? await tx.$queryRaw<Row[]>`
    SELECT DISTINCT ON (field_key) seq, field_key AS key, value, effective_from AS effective, source
    FROM payroll_country_facts
    WHERE book_id = ${bookId}::uuid AND employee_id = ${employeeId}::uuid AND country = ${country}
      AND policy_version = ${policy.version} AND effective_from <= ${asOf}::date
    ORDER BY field_key, effective_from DESC, seq DESC` : []
  const included = rows.filter(r => {
    const f = fields.find(item => item.key === r.key)
    return f && (f.validFor === 'untilChanged' || isoDay(r.effective) === asOf)
  })
  const factIds = included.map(r => r.seq.toString())
  const revision = digest({ term:term.id, country, asOf, policy:policy?.version ?? null, factIds })
  const form = PayrollCountryFactsSchema.parse({ country, asOf, policyVersion:policy?.version ?? null, revision,
    fields:fields.map(({ accepts: _accepts,...definition }) => definition),
    values:Object.fromEntries(included.map(r => [r.key,r.value])),
    evidence:Object.fromEntries(included.map(r => [r.key,{ source:r.source,effectiveFrom:isoDay(r.effective) }])) })
  return { form, factIds }
}
const datedTerm = async (tx:Tx, {bookId,employeeId}:Scope, day:string) =>
  await tx.payrollTerm.findFirst({ where:{ bookId, employeeId, supersededAt: null, effectiveOn:{ lte:new Date(day) } },orderBy:{ effectiveOn:'desc' } }) ?? missing()

export function readPayrollFacts(db:PrismaClient,actor:AuthorizedActionContext,employeeId:string,day:string) {
  return withStaffPayroll(db,actor,employeeId,['peopleView'],async (tx,scope) =>
    (await countryFactsAt(tx,await datedTerm(tx,scope,day),day)).form)
}
export function appendPayrollFacts(db:PrismaClient,actor:AuthorizedActionContext,employeeId:string,raw:unknown) {
  const input = PayrollCountryFactsWriteSchema.parse(raw)
  return withStaffPayroll(db,actor,employeeId,['peopleView','peopleEdit'],async (tx,scope) => {
    const term = await datedTerm(tx,scope,input.effectiveFrom)
    const policy = payrollPolicy(term.country,input.effectiveFrom)
    const previous = await countryFactsAt(tx,term,input.effectiveFrom)
    if (!policy || input.country !== term.country || policy.version !== input.policyVersion
      || previous.form.revision !== input.expectedRevision) return conflict()
    const entries = Object.entries(input.values)
    if (!entries.length) return invalid()
    const data = entries.map(([fieldKey,value]) => {
      const definition = policy.fields.find(f => f.key === fieldKey)
      if (!definition || value !== null && !definition.accepts(value)) return invalid()
      return { ...scope,country:term.country,policyVersion:policy.version,effectiveFrom:new Date(input.effectiveFrom),
        source:input.source,fieldKey,value:value ?? Prisma.JsonNull }
    })
    await tx.payrollCountryFact.createMany({ data })
    return (await countryFactsAt(tx,term,input.effectiveFrom)).form
  })
}
