import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { PayrollAccessSchema, PayrollDetailSchema, PayrollHomeSchema } from '@nessie/schemas/finance-payroll-records'
import { FinanceNativeAccessError, prepareFinanceNativeAccess,
  protectFinanceNativeAction } from '../finance-native-access.js'
import { commandRules, draftReader, payrollPermissions, payrollRules, wasPreparedBy } from './access.js'
import { digest, entryRecord, missing, PayrollError, payslip, periodRecord, slipInclude,
  termRecord } from './records.js'

const view = payrollRules.runView
const bookScope = (actor: AuthorizedActionContext) => ({ organizationId: actor.tenant.organizationId,
  teamId: actor.tenant.teamId! })
function accessRecord(actor: AuthorizedActionContext, grants: Awaited<ReturnType<typeof payrollPermissions>>) {
  return PayrollAccessSchema.parse({ ...bookScope(actor), peopleVisible: grants.has('peopleView'),
    runsVisible: grants.has('runView'),
    allowedCommands: Object.entries(commandRules).filter(([, rules]) => rules.every(rule =>
      grants.has(rule))).map(([name]) => name),
    actions: [...grants].map(k => payrollRules[k]).filter(rule => rule.resourceType === view.resourceType).map(rule =>
      rule.action) })
}
export async function payrollAccess(db: PrismaClient, actor: AuthorizedActionContext) {
  return accessRecord(actor, await payrollPermissions(db, actor))
}
export async function payrollHome(db: PrismaClient, actor: AuthorizedActionContext) {
  const grants = await payrollPermissions(db, actor)
  const peopleVisible = grants.has('peopleView'), runsVisible = grants.has('runView')
  if (!peopleVisible && !runsVisible) throw new FinanceNativeAccessError('policy_denied')
  const readDraft = runsVisible && draftReader(grants)
  const requirements = [...(peopleVisible ? [payrollRules.peopleView] : []), ...(runsVisible ? [view] : []),
    ...(readDraft ? [payrollRules[readDraft]] : [])]
  return protectFinanceNativeAction(db, actor, requirements, async () => {
    const book = bookScope(actor)
    const [employees, periods] = await db.$transaction(async tx => Promise.all([
      peopleVisible ? tx.payrollEmployee.findMany({ where: { book }, orderBy: { employeeNumber: 'asc' },
        include: { terms: { orderBy: { effectiveOn: 'desc' } } } }) : [],
      runsVisible ? tx.payrollPeriod.findMany({ where: { book, ...(!readDraft && { status: 'finalized' }) },
        orderBy: [{ endOn: 'desc' }, { id: 'asc' }] }) : [],
    ]), { isolationLevel: 'RepeatableRead' })
    return PayrollHomeSchema.parse({
      employees: employees.map(employee => ({ id: employee.id, employeeNumber: employee.employeeNumber,
        terms: employee.terms.map(termRecord) })), periods: periods.map(periodRecord), ...accessRecord(actor, grants),
      filing: 'unsupported', payment: 'unsupported',
    })
  })
}

export async function payrollPeriod(db: PrismaClient, actor: AuthorizedActionContext, id: string) {
  const grants = await payrollPermissions(db, actor)
  const readDraft = draftReader(grants)
  return protectFinanceNativeAction(db, actor, readDraft ? [view, payrollRules[readDraft]] : [view], async () => {
    const period = await db.$transaction(tx => tx.payrollPeriod.findFirst({ where: { id, book: bookScope(actor),
      ...(!readDraft && { status: 'finalized' }) }, include: { entries: { orderBy: { id: 'asc' },
        include: slipInclude } } }),
    { isolationLevel: 'RepeatableRead' })
    if (!period) return missing()
    const entries = period.entries.map(entry => {
      if (period.status !== 'finalized') return entryRecord(entry, period)
      const slip = payslip(entry, period)
      if (entry.slipDigest !== digest(slip)) throw new PayrollError('integrity')
      return slip.entry
    })
    return PayrollDetailSchema.parse({ ...periodRecord(period), entries, canApprove: period.status === 'draft' &&
      !!entries.length
      && grants.has('runApprove') && !await wasPreparedBy(db, period.bookId, id, actor.actor.actorId) })
  })
}
export async function readPayslip(db: PrismaClient, actor: AuthorizedActionContext, id: string, download = false) {
  const requirements = download ? [view, payrollRules.runExport] : [view]
  const admissions = await Promise.all(requirements.map(rule => prepareFinanceNativeAccess(db, actor, rule)))
  const recheck = async () => { for (const access of admissions) await access.recheckDelivery(db) }
  try {
    const result = await db.$transaction(async tx => {
      for (const access of admissions) {
        if (download) await access.lockForCommit(tx)
        await access.consume(tx)
      }
      const entry = await tx.payrollEntry.findFirst({ where: { id, period: { status: 'finalized',
        book: bookScope(actor) } },
        include: { period: true, ...slipInclude } })
      if (!entry) return missing()
      const subject = actor.actionContext.uoaIdentity?.subject
      if (subject && await tx.payrollEmployee.findFirst({ where: { bookId: entry.bookId, id: entry.employeeId,
        uoaSubject: subject }, select: { id: true } })) throw new FinanceNativeAccessError('approval_required')
      const slip = payslip(entry, entry.period)
      if (!entry.slipDigest || digest(slip) !== entry.slipDigest) throw new PayrollError('integrity')
      if (download) {
        const command = { entryId: id, periodId: entry.periodId, version: entry.period.version,
          digest: entry.slipDigest }
        await tx.payrollMutation.create({ data: { bookId: entry.bookId, key: randomUUID(),
          actorId: admissions[0]!.sponsorUserId,
          inputHash: digest(command), resultId: id, action: 'download', command } })
      }
      for (const access of admissions) await access.consume(tx)
      return slip
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
    await recheck()
    return result
  } catch (error) {
    await recheck()
    throw error
  }
}
