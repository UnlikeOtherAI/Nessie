import type { Prisma, PrismaClient } from '@prisma/client'
import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PayrollDetailDecisionSchema, PayrollDetailRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'
import type { EmployeeAccess } from '../finance-employee/access.js'
import { payslipProof } from '../finance-employee/presence.js'
import { FinanceNativeAccessError, protectFinanceNativeAction } from '../finance-native-access.js'
import { requireUnrestrictedPayroll } from '../payroll-setup/approvals.js'
import { payrollRules } from './access.js'
import { lockPayrollBook } from './book-lock.js'
import { countryFactsAt, isoDay, withStaffPayroll } from './country-facts.js'
import { conflict, missing, termRecord } from './records.js'

const ownEmployee = (access: EmployeeAccess) => ({ book: access.scope, uoaSubject: access.uoaSubject })
const staffRules = ['peopleView', 'peopleEdit'] as const
const requestFields = { id: true, category: true, requestedAt: true, resolvedAt: true, decision: true,
  correction: true, effectiveOn: true, declineReason: true } as const
type RequestRow = Prisma.PayrollDetailRequestGetPayload<{ select: typeof requestFields }>
const requestRecord = (row: RequestRow) => {
  const { id, category, requestedAt, resolvedAt, decision, correction, effectiveOn, declineReason } = row
  return { id, category, requestedAt: requestedAt.toISOString(),
    resolvedAt: resolvedAt?.toISOString() ?? null, decision,
    correction, effectiveOn: effectiveOn ? isoDay(effectiveOn) : null, declineReason }
}

export async function readOwnPayrollDetails(db: PrismaClient, access: EmployeeAccess) {
  const where = ownEmployee(access)
  const available = Boolean(await db.payrollEmployee.findFirst({ where, select: { id: true } }))
  const hidden = { ...access.scope, available, verifiedUntil: null, employments: [] }
  if (!available || !await payslipProof(db, access)) return hidden
  const today = new Date()
  const employees = await db.payrollEmployee.findMany({
    where, orderBy: [{ employeeNumber: 'asc' }, { id: 'asc' }],
    include: {
      employer: { select: { versions: { where: { effectiveOn: { lte: today } },
        orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }], take: 1, select: { details: true } } } },
      terms: { where: { supersededAt: null, effectiveOn: { lte: today } }, orderBy: { effectiveOn: 'desc' }, take: 1,
        include: { department: { select: { name: true } } } },
      detailRequests: { where: { requesterSubject: access.uoaSubject }, orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
        select: requestFields },
    },
  })
  const employments = await Promise.all(employees.map(async employee => {
    const { id, employeeNumber, employer, terms, detailRequests } = employee
    const payslipName = 'payslipName' in employee && typeof employee.payslipName === 'string' ? employee.payslipName : null
    const version = employer?.versions[0]
    const current = terms[0]
    let term = null
    if (current) {
      const { effectiveOn, jobTitle, country, frequency, currency, basePay } = termRecord(current)
      term = { effectiveOn, jobTitle, country, frequency, currency, basePay,
        departmentName: current.department?.name ?? null }
    }
    const form = current ? (await countryFactsAt(db, current, isoDay(today))).form : null
    const tax = form?.fields.flatMap(field => {
      const value = form.values[field.key], evidence = form.evidence[field.key]
      const safe = typeof value === 'boolean' && (field.kind === 'confirmation' || field.kind === 'boolean')
        || field.kind === 'choice' && field.options?.some(option => option === value)
      const applicable = !field.when || form.values[field.when.key] === field.when.equals
      return field.scope === 'employee' && applicable && safe && value != null && evidence
        ? [{ key: field.key, label: field.label, value, effectiveOn: evidence.effectiveFrom }] : []
    }) ?? []
    const employerName = version ? EmployerDetailsSchema.parse(version.details).legalName : null
    return { id, employeeNumber, payslipName, employer: employerName, term, tax,
      requests: detailRequests.map(requestRecord) }
  }))
  const proof = await payslipProof(db, access)
  if (!proof) return hidden
  return { ...hidden, verifiedUntil: proof.toISOString(), employments }
}

export async function requestPayrollDetails(db: PrismaClient, access: EmployeeAccess,
  input: z.infer<typeof PayrollDetailRequestSchema>) {
  const deny = () => { throw new FinanceNativeAccessError('approval_required') }
  if (!await payslipProof(db, access)) return deny()
  const result = await db.$transaction(async tx => {
    await lockPayrollBook(tx, access.scope)
    await access.check(tx)
    if (!await payslipProof(tx, access)) return deny()
    const employee = await tx.payrollEmployee.findFirst({
      where: { ...ownEmployee(access), id: input.employeeId }, select: { id: true, bookId: true },
    })
    if (!employee) return missing()
    const where = { bookId: employee.bookId, employeeId: employee.id,
      requesterSubject: access.uoaSubject, category: input.category }
    const prior = await tx.payrollDetailRequest.findUnique({ where: { id: input.key } })
    if (prior) {
      const priorEffectiveOn = prior.effectiveOn ? isoDay(prior.effectiveOn) : undefined
      if (prior.bookId !== where.bookId || prior.employeeId !== where.employeeId ||
        prior.requesterSubject !== where.requesterSubject || prior.category !== where.category ||
        prior.correction !== input.correction || priorEffectiveOn !== input.effectiveOn) return conflict()
      return { id: prior.id }
    }
    const pending = await tx.payrollDetailRequest.findFirst({ where: { ...where, decision: null },
      select: { id: true } })
    if (pending) return conflict()
    const request = await tx.payrollDetailRequest.create({
      data: { id: input.key, ...where, correction: input.correction,
        effectiveOn: input.effectiveOn ? new Date(input.effectiveOn) : null }, select: { id: true } })
    await access.check(tx)
    if (!await payslipProof(tx, access)) return deny()
    return request
  })
  if (!await payslipProof(db, access)) return deny()
  return result
}

export async function payrollDetailInbox(db: PrismaClient, actor: AuthorizedActionContext,
  employeeId: string | undefined, page: number) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const actorId = actor.actor.actorId
  const requests = await protectFinanceNativeAction(db, actor, staffRules.map(rule => payrollRules[rule]), async () => {
    const where = { ...scope, employeeId, subject: actor.actionContext.uoaIdentity?.subject ?? null, page }
    await requireUnrestrictedPayroll(db, scope, actorId)
    return db.$queryRaw<Array<RequestRow & { employeeId: string; employeeNumber: string }>>`
      SELECT r.id, r.category, r.requested_at AS "requestedAt", r.resolved_at AS "resolvedAt", r.decision,
        r.correction, r.effective_on AS "effectiveOn", r.decline_reason AS "declineReason",
        e.id AS "employeeId", e.employee_number AS "employeeNumber"
      FROM payroll_detail_requests r
      JOIN payroll_employees e ON e.id = r.employee_id AND e.book_id = r.book_id
      JOIN payroll_books b ON b.id = r.book_id
      WHERE b.organization_id = ${where.organizationId}::uuid AND b.team_id = ${where.teamId}::uuid
        AND e.uoa_subject = r.requester_subject AND e.uoa_subject IS DISTINCT FROM ${where.subject}
        AND (${where.employeeId ?? null}::uuid IS NULL AND r.decision IS NULL OR e.id = ${where.employeeId ?? null}::uuid)
      ORDER BY (r.decision IS NULL) DESC, r.requested_at DESC, r.id DESC
      LIMIT 26 OFFSET ${(where.page - 1) * 25}`
  })
  await requireUnrestrictedPayroll(db, scope, actorId)
  return { ...scope, requests: requests.slice(0, 25).map(row => ({
    ...requestRecord(row), correction: employeeId ? row.correction : null,
    effectiveOn: employeeId && row.effectiveOn ? isoDay(row.effectiveOn) : null,
    employeeId: row.employeeId, employeeNumber: row.employeeNumber,
  })), more: requests.length > 25 }
}

export function decidePayrollDetails(db: PrismaClient, actor: AuthorizedActionContext,
  employeeId: string, requestId: string, input: z.infer<typeof PayrollDetailDecisionSchema>) {
  const { decision } = input
  const declineReason = decision === 'declined' ? input.reason : null
  return withStaffPayroll(db, actor, employeeId, staffRules, async (tx, scope) => {
    const employee = await tx.payrollEmployee.findUniqueOrThrow({
      where: { id: employeeId }, select: { uoaSubject: true },
    })
    if (!employee.uoaSubject) return missing()
    const request = await tx.payrollDetailRequest.findFirst({
      where: { id: requestId, bookId: scope.bookId, employeeId, requesterSubject: employee.uoaSubject },
    })
    if (!request) return missing()
    if (request.decision) {
      if (request.decision !== decision || request.declineReason !== declineReason) return conflict()
      return requestRecord(request)
    }
    const updated = await tx.payrollDetailRequest.update({ where: { id: requestId },
      data: { decision, declineReason, resolvedBy: scope.actorId, resolvedAt: new Date() }, select: requestFields })
    return requestRecord(updated)
  })
}


export async function withdrawPayrollDetails(db: PrismaClient, access: EmployeeAccess, employeeId: string,
  requestId: string) {
  const deny = () => { throw new FinanceNativeAccessError('approval_required') }
  if (!await payslipProof(db, access)) return deny()
  const result = await db.$transaction(async tx => {
    await lockPayrollBook(tx, access.scope)
    await access.check(tx)
    if (!await payslipProof(tx, access)) return deny()
    const request = await tx.payrollDetailRequest.findFirst({
      where: { id: requestId, employeeId, requesterSubject: access.uoaSubject, employee: ownEmployee(access) },
    })
    if (!request) return missing()
    if (request.decision) return request.decision === 'withdrawn' ? { id: requestId } : conflict()
    await tx.payrollDetailRequest.update({ where: { id: requestId }, data: {
      decision: 'withdrawn', resolvedBy: access.actor.actor.actorId, resolvedAt: new Date(),
    } })
    await access.check(tx)
    if (!await payslipProof(tx, access)) return deny()
    return { id: requestId }
  })
  if (!await payslipProof(db, access)) return deny()
  return result
}
