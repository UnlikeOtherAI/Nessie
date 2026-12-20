import type { EmployeeAccess } from '../finance-employee/access.js'
import { isOwnPayslip, requireExportProof } from './recipient-access.js'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { EmployerDetailsSchema } from '@nessie/schemas/finance-payroll-setup'
import { nextPayrollPeriod } from '../payroll-setup/schedule.js'
import { deferredPayroll, payConflicts } from './deferred.js'
import { departmentPeriods } from './participation-scope.js'
import { canSignRun, runParticipation } from './participation.js'
import { payrollReview, staleTermEmployees } from './review.js'
import { approvalLimits, payrollVisibilityLimit } from '../payroll-setup/approvals.js'
import { approvalAttention } from './run-attention.js'
import { payslipView } from './payslip-view.js'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { displayPayrollPaymentState, payrollPaymentState, paymentTimezone } from './payments.js'
import { PayrollAccessSchema, PayrollDetailSchema, PayrollHomeSchema } from '@nessie/schemas/finance-payroll-records'
import { FinanceNativeAccessError, prepareFinanceNativeAccess,
  protectFinanceNativeAction } from '../finance-native-access.js'
import { commandRules, draftReader, payrollPermissions, payrollRules } from './access.js'
import { digest, entryRecord, missing, PayrollError, payslip, periodRecord,
  termRecord } from './records.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceEntityRef,
} from '../finance-entities/scope.js'

const view = payrollRules.runView
const bookScope = (actor: AuthorizedActionContext) => ({ organizationId: actor.tenant.organizationId,
  teamId: actor.tenant.teamId! })

async function resolvePayrollBook(
  db: PrismaClient | Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string },
  entityRef?: FinanceEntityRef,
) {
  const resolved = await resolveFinanceEntityKey(db, scope, entityRef?.entityId ?? entityRef?.entityKey)
  const book = await db.payrollBook.findUnique({
    where: financeBookKeyWhere({ ...scope, entityKey: resolved.entityKey }),
    select: { id: true },
  })
  return { entityKey: resolved.entityKey, bookId: book?.id ?? null }
}
export async function recheckPayrollLimit(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  previous: string[] | null, accountant = false) {
  const limit = await payrollVisibilityLimit(db, bookScope(actor), actor.actor.actorId, accountant)
  if (limit !== null && (previous === null || previous.some(id => !limit.includes(id))))
    throw new FinanceNativeAccessError('policy_denied')
}
function accessRecord(actor: AuthorizedActionContext,
  grants: Awaited<ReturnType<typeof payrollPermissions>>, restricted: boolean, peopleRestricted = restricted) {
  return PayrollAccessSchema.parse({ ...bookScope(actor), peopleVisible: !peopleRestricted && grants.has('peopleView'),
    runsVisible: grants.has('runView'),
    canExportPapers: !peopleRestricted && grants.has('runView') && grants.has('runExport'),
    allowedCommands: Object.entries(commandRules).filter(([name, rules]) => (!restricted || name === 'approve') && rules.every(rule =>
      grants.has(rule))).map(([name]) => name),
    actions: [...grants].map(k => payrollRules[k]).filter(rule => rule.resourceType === view.resourceType && (!restricted || ['view','approve','export'].includes(rule.action))).map(rule =>
      rule.action) })
}
export async function payrollAccess(db: PrismaClient, actor: AuthorizedActionContext,
  entityRef?: FinanceEntityRef) {
  const grants = await payrollPermissions(db, actor)
  const scope = bookScope(actor), userId = actor.actor.actorId
  await resolveFinanceEntityKey(db, scope, entityRef?.entityId ?? entityRef?.entityKey)
  const limit = await payrollVisibilityLimit(db, scope, userId)
  const peopleRestricted = limit !== null && await payrollVisibilityLimit(db, scope, userId, true) !== null
  return accessRecord(actor, grants, limit !== null, peopleRestricted)
}
export async function payrollHome(db: PrismaClient, actor: AuthorizedActionContext,
  entityRef?: FinanceEntityRef) {
  const grants = await payrollPermissions(db, actor)
  const peopleVisible = grants.has('peopleView'), runsVisible = grants.has('runView')
  if (!peopleVisible && !runsVisible) throw new FinanceNativeAccessError('policy_denied')
  const readDraft = runsVisible && draftReader(grants)
  const requirements = [...(peopleVisible ? [payrollRules.peopleView] : []), ...(runsVisible ? [view] : []),
    ...(readDraft ? [payrollRules[readDraft]] : [])]
  return protectFinanceNativeAction(db, actor, requirements, async () => {
    const book = bookScope(actor)
    const limit = await payrollVisibilityLimit(db, book, actor.actor.actorId)
    const finalLimit = await payrollVisibilityLimit(db, book, actor.actor.actorId, true)
    const snapshot = await db.$transaction(async tx => {
      const { bookId } = await resolvePayrollBook(tx, book, entityRef)
      const restricted = limit !== null
      const employees = bookId && peopleVisible && finalLimit === null ? await tx.payrollEmployee.findMany({
        where: { bookId },
        orderBy: { employeeNumber: 'asc' }, include: { terms: { orderBy: [{ effectiveOn: 'desc' },
          { supersededAt: { sort: 'desc', nulls: 'first' } }],
          include: { department: { select: { name: true } } } } } }) : []
      const periods = bookId && runsVisible ? await tx.payrollPeriod.findMany({
        where: { bookId, ...(!readDraft && { status: 'finalized' }),
          ...(restricted && { OR: [...(finalLimit === null ? [{ status: 'finalized' as const }] : []),
            { id: { in: await departmentPeriods(tx, book, limit) } }] }) },
        orderBy: [{ endOn: 'desc' }, { id: 'asc' }] }) : []
      const approvalRuns = await approvalAttention(tx, periods, actor.actor.actorId, limit, grants.has('runApprove'))
      const employerIds = [...employees, ...periods].flatMap(record => record.employerId ? [record.employerId] : [])
      const choose = !restricted && (grants.has('peopleCreate') || grants.has('peopleEdit') || grants.has('runCreate'))
      const choices = bookId ? await tx.payrollEmployer.findMany({
        where: { bookId, ...(!choose && { id: { in: employerIds } }) },
        include: { versions: { orderBy: [{ effectiveOn: 'desc' }, { revision: 'desc' }] },
          departments: { where: { archived: false, ...(restricted && { id: { in: limit } }) },
            select: { id: true, name: true }, orderBy: { name: 'asc' } } } }) : []
      const today = new Date()
      const deferredPeople = bookId && choose && grants.has('runCreate') && grants.has('peopleView') && periods[0]
        ? await deferredPayroll(tx, bookId) : []
      return { deferredPeople, employees: employees.map(employee => ({ id: employee.id, employerId: employee.employerId,
        employeeNumber: employee.employeeNumber, uoaSubject: employee.uoaSubject, payslipName: employee.payslipName,
        terms: employee.terms.map(term => ({ ...termRecord(term),
          departmentId: term.departmentId, departmentName: term.department?.name ?? null,
          replacesTermId: term.replacesTermId, reason: term.reason, superseded: !!term.supersededAt })) })),
        periods: periods.map(p => ({ ...periodRecord(p), ...(restricted && { reason: null }),
          attention: approvalRuns.has(p.id) ? 'approve' : p.status === 'approved' && !restricted && grants.has('runEdit')
            ? 'finish' : undefined })),
        employers: choices.flatMap(e => {
          const version = e.versions.find(v => v.effectiveOn <= today) ?? e.versions.at(-1)
          return version ? [{ id: e.id, country: e.country, departments: e.departments,
            legalName: EmployerDetailsSchema.parse(version.details).legalName,
            nextPeriod: !restricted && grants.has('runCreate') ? nextPayrollPeriod(e.versions,
              periods.find(p => p.employerId === e.id && !p.correctsPeriodId)?.endOn, today) : null }] : []
        }) }
    }, { isolationLevel: 'RepeatableRead' })
    await recheckPayrollLimit(db, actor, limit)
    await recheckPayrollLimit(db, actor, finalLimit, true)
    return PayrollHomeSchema.parse({ ...snapshot, ...accessRecord(actor, grants, limit !== null, finalLimit !== null),
      filing: 'unsupported', payment: 'recorded',
    })
  })
}

export async function payrollPeriod(db: PrismaClient, actor: AuthorizedActionContext, id: string,
  personDisplays?: LivePersonDisplayResolver, includeReportingTimezone = false,
  entityRef?: FinanceEntityRef) {
  const grants = await payrollPermissions(db, actor)
  const readDraft = draftReader(grants)
  return protectFinanceNativeAction(db, actor, readDraft ? [view, payrollRules[readDraft]] : [view], async () => {
    const scope = bookScope(actor)
    const preResolved = await resolvePayrollBook(db, scope, entityRef)
    const finalized = preResolved.bookId
      ? !!await db.payrollPeriod.findFirst({
          where: { id, bookId: preResolved.bookId, status: 'finalized' },
          select: { id: true },
        })
      : false
    const limit = await payrollVisibilityLimit(db, scope, actor.actor.actorId, finalized)
    const visible = limit === null ? {} : { term: { departmentId: { in: limit } } }
    const result = await db.$transaction(async tx => {
      const { bookId } = await resolvePayrollBook(tx, scope, entityRef)
      if (!bookId) return missing()
      if (limit !== null && !(await departmentPeriods(tx, scope, limit, id)).length) return missing()
      const period = await tx.payrollPeriod.findFirst({ where: { id, bookId,
        ...(!readDraft && { status: 'finalized' }) },
        include: { entries: { where: visible, orderBy: { id: 'asc' }, include: { slipName: true, term: { include: {
          employee: { select: { employeeNumber: true, payslipName: true } }, department: { select: { name: true } },
        } } } }, _count: { select: { entries: true } }, approvals: { select: { groupKey: true, version: true } } } })
      if (!period) return missing()
      const entries = period.entries.map(entry => {
        const department = { payslipName: period.status === 'finalized' ? entry.slipName?.workerName ?? null
          : entry.term.employee.payslipName, departmentId: entry.term.departmentId,
          departmentName: entry.term.department?.name ?? null }
        if (period.status !== 'finalized') return { ...entryRecord(entry, period), ...department }
        const slip = payslip(entry, period)
        if (entry.slipDigest !== digest(slip)) throw new PayrollError('integrity')
        return { ...slip.entry, ...department }
      })
      const runEmployees = limit === null ? entries : await tx.payrollEntry.findMany({
        where: { periodId: id }, select: { employeeId: true },
      })
      const participation = await runParticipation(tx, period, runEmployees.map(e => e.employeeId))
      const canSee = (p: { departmentId: string | null }) =>
        limit === null || (!!p.departmentId && limit.includes(p.departmentId))
      const outstandingPeople = participation.outstandingPeople.filter(canSee)
      const excludedPeople = participation.excludedPeople.filter(canSee)
      const participationHistory = participation.participationHistory.filter(canSee)
      const staleTermEmployeeIds = await staleTermEmployees(tx, period, entries)
      const approvalLimit = await approvalLimits(tx, scope, actor.actor.actorId)
      const decision = await canSignRun(tx, period, actor.actor.actorId, { limit: approvalLimit,
        departmentIds: [...entries, ...excludedPeople].map(e => e.departmentId),
        signed: period.approvals.filter(a => a.version === period.version).map(a => a.groupKey),
        staleTerms: staleTermEmployeeIds.length, outstanding: outstandingPeople.length, entryCount: period._count.entries + excludedPeople.length, permitted: grants.has('runApprove') })
      const mayEdit = limit === null && grants.has('runEdit') && grants.has('peopleView')
      const conflicts = mayEdit && period.status === 'draft'
        ? await payConflicts(tx, period, [...outstandingPeople, ...entries].map(p => p.employeeId)) : {}
      const review = await payrollReview(tx, period, entries, limit, mayEdit)
      const payments = await payrollPaymentState(tx, period, entries.map(entry => entry.id), limit === null)
      return { ...periodRecord(period), ...(limit !== null && { reason: null }), ...review,
        ...decision, entries, staleTermEmployeeIds, payments, outstandingPeople, excludedPeople, participationHistory,
        overlappingPay: [], ...conflicts,
        paperDownloads: limit === null && period.status === 'finalized' ? (await tx.payrollMutation.findMany({
          where: { bookId: period.bookId, resultId: period.id, action: 'working_papers_download' },
          orderBy: [{ createdAt: 'desc' }, { key: 'asc' }], select: { key: true, createdAt: true },
        })).map(row => ({ id: row.key, at: row.createdAt.toISOString() })) : [],
        canManageApprovalSettings: limit === null && grants.has('setupView') && grants.has('setupAdmin'),
        outsideDepartmentCount: period._count.entries - entries.length }
    }, { isolationLevel: 'RepeatableRead' })
    const payments = await displayPayrollPaymentState(db, result.payments, {
      ...bookScope(actor), identity: actor.actionContext.uoaIdentity,
    }, personDisplays)
    const reportingTimezone = includeReportingTimezone
      ? await paymentTimezone(db, { ...scope, entityKey: preResolved.entityKey })
      : undefined
    await recheckPayrollLimit(db, actor, limit, finalized)
    return PayrollDetailSchema.parse({ ...result,
      payments: { ...payments, ...(reportingTimezone && { reportingTimezone }) },
    })
  })
}
export async function readPayslip(db: PrismaClient, actor: AuthorizedActionContext, id: string, download = false,
  workingPapers?: { own: EmployeeAccess | null; receipts: Prisma.PayrollMutationCreateManyInput[] },
  entityRef?: FinanceEntityRef) {
  const requirements = download || workingPapers ? [view, payrollRules.runExport] : [view]
  const admissions = await Promise.all(requirements.map(rule => prepareFinanceNativeAccess(db, actor, rule)))
  const recheck = async () => { for (const access of admissions) await access.recheckDelivery(db) }
  try {
    const scope = bookScope(actor)
    const limit = await payrollVisibilityLimit(db, scope, actor.actor.actorId, true)
    const result = await db.$transaction(async tx => {
      for (const access of admissions) {
        if (download) await access.lockForCommit(tx)
        await access.consume(tx)
      }
      const { bookId } = await resolvePayrollBook(tx, scope, entityRef)
      if (!bookId) return missing()
      const entry = await tx.payrollEntry.findFirst({
        where: {
          id,
          bookId,
          ...(limit !== null && { term: { departmentId: { in: limit } } }),
          period: { status: 'finalized', bookId },
        },
        include: { period: true, recipient: { select: { uoaSubject: true } },
          term: { include: { employee: { select: { employeeNumber: true, uoaSubject: true } } } } } })
      if (!entry) return missing()
      const subject = actor.actionContext.uoaIdentity?.subject
      if (isOwnPayslip(subject, entry)) {
        if (!workingPapers) throw new PayrollError('own_payslip')
        await requireExportProof(tx, actor, workingPapers.own)
      }
      const slip = payslip(entry, entry.period)
      if (!entry.slipDigest || digest(slip) !== entry.slipDigest) throw new PayrollError('integrity')
      if (download) {
        const command = { entryId: id, periodId: entry.periodId, version: entry.period.version,
          digest: entry.slipDigest }
        const receipt = { bookId: entry.bookId, key: randomUUID(), actorId: admissions[0]!.sponsorUserId,
          inputHash: digest(command), resultId: id, action: 'download', command }
        if (workingPapers) workingPapers.receipts.push(receipt)
        else await tx.payrollMutation.create({ data: receipt })
      }
      const presentation = await payslipView(tx, slip, bookScope(actor))
      for (const access of admissions) await access.consume(tx)
      return { ...slip, ...(limit !== null && { period: { ...slip.period, reason: null } }), view: presentation }
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
    await recheck()
    await recheckPayrollLimit(db, actor, limit, true)
    return result
  } catch (error) {
    await recheck()
    throw error
  }
}
