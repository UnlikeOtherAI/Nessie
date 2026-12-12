import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PayrollDetailDecisionSchema, PayrollDetailRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'
import type { EmployeeAccess } from '../finance-employee/access.js'
import { payslipProof } from '../finance-employee/presence.js'
import { FinanceNativeAccessError, protectFinanceNativeAction } from '../finance-native-access.js'
import { requireUnrestrictedPayroll } from '../payroll-setup/approvals.js'
import { payrollRules } from './access.js'
import { lockPayrollBook } from './command.js'
import { countryFactsAt, isoDay, withStaffPayroll } from './country-facts.js'
import { conflict, missing, termRecord } from './records.js'

const ownEmployee = (access: EmployeeAccess) => ({ book: access.scope, uoaSubject: access.uoaSubject })
const staffRules = ['peopleView', 'peopleEdit'] as const
type RequestRow = {
  id: string
  bookId: string
  employeeId: string
  requesterSubject: string
  category: string
  requestedAt: Date
  resolvedAt: Date | null
  resolvedBy: string | null
  decision: string | null
  correction: string
  effectiveOn: Date | null
  declineReason: string | null
}
const payrollRequestScopeId = (bookId: string, employeeId: string): string => `${bookId}:${employeeId}`
const parsePayrollDetailRequest = (row: {
  id: string | null
  operationKey: string
  scopeId: string
  status: string | null
  payload: unknown
  createdAt: Date
}): RequestRow => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  const [scopeBookId = '', scopeEmployeeId = ''] = row.scopeId.split(':')
  return {
    id: row.id ?? row.operationKey,
    bookId: typeof p.bookId === 'string' ? p.bookId : scopeBookId,
    employeeId: typeof p.employeeId === 'string' ? p.employeeId : scopeEmployeeId,
    requesterSubject: typeof p.requesterSubject === 'string' ? p.requesterSubject : '',
    category: typeof p.category === 'string' ? p.category : '',
    requestedAt: row.createdAt,
    resolvedAt: typeof p.resolvedAt === 'string' ? new Date(p.resolvedAt) : null,
    resolvedBy: typeof p.resolvedBy === 'string' ? p.resolvedBy : null,
    decision: row.status ?? (typeof p.decision === 'string' ? p.decision : null),
    correction: typeof p.correction === 'string' ? p.correction : '',
    effectiveOn: typeof p.effectiveOn === 'string' ? new Date(p.effectiveOn) : null,
    declineReason: typeof p.declineReason === 'string' ? p.declineReason : null,
  }
}
const toPayrollDetailPayload = (row: Omit<RequestRow, 'id' | 'requestedAt'>): Prisma.InputJsonValue => ({
  bookId: row.bookId,
  employeeId: row.employeeId,
  requesterSubject: row.requesterSubject,
  category: row.category,
  correction: row.correction,
  effectiveOn: row.effectiveOn ? isoDay(row.effectiveOn) : null,
  declineReason: row.declineReason,
  resolvedAt: row.resolvedAt?.toISOString() ?? null,
  resolvedBy: row.resolvedBy,
  decision: row.decision,
}) as unknown as Prisma.InputJsonValue
const requestRecord = (row: Pick<RequestRow, 'id' | 'category' | 'requestedAt' | 'resolvedAt' | 'decision' | 'correction' | 'effectiveOn' | 'declineReason'>) => {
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
    },
  })
  const scopeIds = employees.map((e) => payrollRequestScopeId(e.bookId, e.id))
  const rawRequests = scopeIds.length > 0
    ? await db.operationReceipt.findMany({
      where: { scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST, scopeId: { in: scopeIds } },
      orderBy: [{ createdAt: 'desc' }, { operationKey: 'desc' }],
    })
    : []
  const requestsByEmployee = new Map<string, RequestRow[]>()
  for (const raw of rawRequests) {
    const parsed = parsePayrollDetailRequest(raw)
    if (parsed.requesterSubject !== access.uoaSubject) continue
    const list = requestsByEmployee.get(parsed.employeeId) ?? []
    list.push(parsed)
    requestsByEmployee.set(parsed.employeeId, list)
  }
  const employments = await Promise.all(employees.map(async employee => {
    const { id, employeeNumber, employer, terms } = employee
    const detailRequests = requestsByEmployee.get(id) ?? []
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
    const priorReceipt = await tx.operationReceipt.findUnique({ where: { id: input.key } })
    const prior = priorReceipt?.scopeKind === OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST
      ? parsePayrollDetailRequest(priorReceipt)
      : null
    if (prior) {
      const priorEffectiveOn = prior.effectiveOn ? isoDay(prior.effectiveOn) : undefined
      if (prior.bookId !== where.bookId || prior.employeeId !== where.employeeId ||
        prior.requesterSubject !== where.requesterSubject || prior.category !== where.category ||
        prior.correction !== input.correction || priorEffectiveOn !== input.effectiveOn) return conflict()
      return { id: prior.id }
    }
    const scopeId = payrollRequestScopeId(employee.bookId, employee.id)
    const pendingRows = await tx.operationReceipt.findMany({
      where: { scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST, scopeId, status: null },
    })
    const pending = pendingRows
      .map(parsePayrollDetailRequest)
      .find((r) => r.requesterSubject === access.uoaSubject && r.category === input.category)
    if (pending) return conflict()
    await tx.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST,
        scopeId,
        operationKey: input.key,
        id: input.key,
        status: null,
        payload: toPayrollDetailPayload({
          bookId: employee.bookId,
          employeeId: employee.id,
          requesterSubject: access.uoaSubject,
          category: input.category,
          correction: input.correction,
          effectiveOn: input.effectiveOn ? new Date(input.effectiveOn) : null,
          declineReason: null,
          resolvedAt: null,
          resolvedBy: null,
          decision: null,
        }),
      },
    })
    const request = { id: input.key }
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
    return db.$queryRaw<Array<Pick<RequestRow, 'id' | 'category' | 'requestedAt' | 'resolvedAt' | 'decision' | 'correction' | 'effectiveOn' | 'declineReason'> & { employeeId: string; employeeNumber: string }>>`
      SELECT r.id::text AS id, r.payload->>'category' AS category, r.created_at AS "requestedAt",
        NULLIF(r.payload->>'resolvedAt', '')::timestamptz AS "resolvedAt",
        r.status AS decision,
        r.payload->>'correction' AS correction,
        NULLIF(r.payload->>'effectiveOn', '')::date AS "effectiveOn",
        r.payload->>'declineReason' AS "declineReason",
        e.id::text AS "employeeId", e.employee_number AS "employeeNumber"
      FROM operation_receipts r
      JOIN payroll_employees e ON e.id = (r.payload->>'employeeId')::uuid AND e.book_id = (r.payload->>'bookId')::uuid
      JOIN payroll_books b ON b.id = e.book_id
      WHERE r.scope_kind = ${OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST}
        AND b.organization_id = ${where.organizationId}::uuid AND b.team_id = ${where.teamId}::uuid
        AND e.uoa_subject = r.payload->>'requesterSubject' AND e.uoa_subject IS DISTINCT FROM ${where.subject}
        AND (${where.employeeId ?? null}::uuid IS NULL AND r.status IS NULL OR e.id = ${where.employeeId ?? null}::uuid)
      ORDER BY (r.status IS NULL) DESC, r.created_at DESC, r.id DESC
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
    const receipt = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST,
          scopeId: payrollRequestScopeId(scope.bookId, employeeId),
          operationKey: requestId,
        },
      },
    })
    const request = receipt ? parsePayrollDetailRequest(receipt) : null
    if (!request || request.requesterSubject !== employee.uoaSubject) return missing()
    if (request.decision) {
      if (request.decision !== decision || request.declineReason !== declineReason) return conflict()
      return requestRecord(request)
    }
    const next: RequestRow = { ...request, decision, declineReason, resolvedBy: scope.actorId, resolvedAt: new Date() }
    const updated = await tx.operationReceipt.update({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST,
          scopeId: payrollRequestScopeId(scope.bookId, employeeId),
          operationKey: requestId,
        },
      },
      data: { status: decision, payload: toPayrollDetailPayload(next) },
    })
    return requestRecord(parsePayrollDetailRequest(updated))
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
    const employee = await tx.payrollEmployee.findFirst({
      where: { ...ownEmployee(access), id: employeeId },
      select: { id: true, bookId: true },
    })
    if (!employee) return missing()
    const key = {
      scopeKind: OPERATION_RECEIPT_SCOPE.PAYROLL_DETAIL_REQUEST,
      scopeId: payrollRequestScopeId(employee.bookId, employee.id),
      operationKey: requestId,
    }
    const receipt = await tx.operationReceipt.findUnique({ where: { scopeKind_scopeId_operationKey: key } })
    const request = receipt ? parsePayrollDetailRequest(receipt) : null
    if (!request || request.requesterSubject !== access.uoaSubject) return missing()
    if (request.decision) return request.decision === 'withdrawn' ? { id: requestId } : conflict()
    await tx.operationReceipt.update({
      where: { scopeKind_scopeId_operationKey: key },
      data: {
        status: 'withdrawn',
        payload: toPayrollDetailPayload({
          ...request,
          decision: 'withdrawn',
          resolvedBy: access.actor.actor.actorId,
          resolvedAt: new Date(),
        }),
      },
    })
    await access.check(tx)
    if (!await payslipProof(tx, access)) return deny()
    return { id: requestId }
  })
  if (!await payslipProof(db, access)) return deny()
  return result
}
