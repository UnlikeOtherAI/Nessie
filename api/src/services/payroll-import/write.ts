import { reviseDraftRoster } from '../finance-payroll/roster-revisions.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { writeImportedHours, undoImportedHours } from '../payroll-time/days.js'
import { hoursPeriod, type ImportSource, type ImportChoices } from '@nessie/schemas/payroll-import'
import { z } from 'zod'
import { requirePayrollTeamSubjects } from '../finance-payroll/member-binding.js'
import { applyPayrollCommand, writePayroll } from '../finance-payroll/command.js'
import { saveEntry } from '../finance-payroll/entries.js'
import { conflict, digest, invalid, missing } from '../finance-payroll/records.js'
import { importContext } from './context.js'
import { planImport } from './preview.js'
import { evidence, history, importAction, undoAction, snapshotSchema } from './history.js'
import { readTable } from './source.js'

type Tx = Prisma.TransactionClient
type Snapshot = z.infer<typeof snapshotSchema>
export async function validateImportSubjects(db: PrismaClient, actor: AuthorizedActionContext, target: string,
  choices: ImportChoices, assuranceResolver?: Parameters<typeof requirePayrollTeamSubjects>[3],
  rosterTransport?: Parameters<typeof requirePayrollTeamSubjects>[4]) {
  const subjects = choices.decisions.flatMap(row => row.uoaSubject ? [row.uoaSubject] : [])
  if (!subjects.length) return
  if (target !== 'people') return invalid()
  await requirePayrollTeamSubjects(db, actor, subjects, assuranceResolver, rosterTransport)
}

export async function applyImport(db: PrismaClient, actor: AuthorizedActionContext, target:string,
  input:{ key:string; source:ImportSource; choices:ImportChoices; token:string },
  assuranceResolver?: Parameters<typeof requirePayrollTeamSubjects>[3],
  rosterTransport?: Parameters<typeof requirePayrollTeamSubjects>[4]) {
  const { key,source,choices,token } = input
  const hoursId = hoursPeriod(target)
  const table = await readTable(source)
  return writePayroll(db, actor, { key, action:importAction(target), intent:{ target,
    name:source.name, hash:table.hash, token, choices },
    prepare: () => validateImportSubjects(db, actor, target, choices, assuranceResolver, rosterTransport),
    run:async (tx,bookId,actorId) => {
      if ((await history(tx,bookId,target,table.hash,choices.employerId)).length) return conflict()
      const context = await importContext(tx,bookId,target,choices.employerId)
      const { planned, preview } = planImport(table,choices,context)
      if (!preview.token || preview.token !== token) return conflict()
      const snapshots: Snapshot[] = []
      const period = target === 'people' ? null : await tx.payrollPeriod.findFirstOrThrow({ where:{ id:hoursId ?? target,bookId } })
      for (const item of planned) {
        let employeeId = item.employeeId
        if (!employeeId) {
          if (target !== 'people' || !context.employerId || !item.payslipName) return invalid()
          employeeId = await applyPayrollCommand(tx,bookId,actorId,{ action:'employee',employerId:context.employerId,
            employeeNumber: item.number, payslipName: item.payslipName,
            ...(item.uoaSubject && { uoaSubject: item.uoaSubject }) })
        }
        const snapshot: Snapshot = { employeeId,row:item.row }
        if (hoursId && item.day) {
          snapshot.revisionId = await writeImportedHours(tx, { bookId, periodId:hoursId, employeeId,
            actorId, date:item.day.date, ...item.day.hours, filename:source.name, row:item.row, importId:key })
        } else if (target === 'people') {
          snapshot.created = !item.employeeId
          if (item.terms) snapshot.termId = await applyPayrollCommand(tx,bookId,actorId,{ ...item.terms,employeeId })
        } else {
          if (!period || !item.lines || !item.employeeId) return invalid()
          const old = await tx.payrollEntry.findFirst({ where:{ bookId, periodId:target, employeeId } })
          snapshot.before = old ? { termId:old.termId, source:old.source,
            lines:old.lines, sourceReference:old.sourceReference,
            gross:old.gross.toFixed(), net:old.net.toFixed(), employerLiability:old.employerLiability.toFixed() } : null
          snapshot.entryId = await saveEntry(tx,period,{ action:'entry', employeeId,periodId:target,version:context.version,
            sourceReference:source.name + ' #' + item.row, lines:item.lines },{ kind:'provider_import', importId:key,row:item.row })
        }
        snapshots.push(snapshot)
      }
      const audit = { target, ...(period && { periodId:period.id }), source,
        hash:table.hash, columnsKey:digest(table.columns),
        choices, count:planned.length,snapshots }
      return { id:key, audit }
    } })
}

async function undoRows(tx:Tx, bookId:string, target:string, id:string, snapshots:Snapshot[], actorId:string) {
  if (hoursPeriod(target)) {
    for (const row of snapshots) {
      if (!row.revisionId) return conflict()
      await undoImportedHours(tx, { bookId, revisionId:row.revisionId, actorId })
    }
    return
  }
  if (target === 'people') {
    // The database permits deletion only of unused rows explicitly created in this receipt.
    await tx.$executeRaw`SELECT set_config('nessie.payroll_undo', ${id}, true)`
    for (const s of snapshots) {
      if (s.termId) {
        if (await tx.payrollEntry.findFirst({ where:{ bookId,termId:s.termId }, select:{id:true} })) return conflict()
        const term = await tx.payrollTerm.delete({
          where: { bookId_employeeId_id: { bookId, employeeId: s.employeeId, id: s.termId } },
          include: { employee: { select: { employerId: true } } } })
        await reviseDraftRoster(tx, actorId, term, term.employee.employerId)
      }
      if (s.created) {
        if (await tx.payrollTerm.count({ where:{bookId,employeeId:s.employeeId} })) return conflict()
        await tx.payrollEmployee.delete({ where:{ bookId_id:{bookId,id:s.employeeId} } })
      }
    }
    return
  }
  const period = await tx.payrollPeriod.findFirst({ where:{ id:target,bookId } })
  if (!period) return missing()
  if (period.status !== 'draft') return conflict()
  for (const s of snapshots) {
    const current = await tx.payrollEntry.findFirst({ where:{ bookId,
      periodId:target,id:s.entryId,employeeId:s.employeeId,
      source:{ path:['importId'], equals:id } } })
    if (!current || !s.entryId) return conflict()
    if (s.before) await tx.payrollEntry.update({ where:{id:current.id},data:s.before })
    else await tx.payrollEntry.delete({ where:{id:current.id} })
  }
  await tx.payrollPeriod.update({ where:{id:target},data:{version:{increment:1}} })
}
export function undoImport(db:PrismaClient, actor:AuthorizedActionContext, target:string, key:string,id:string) {
  return writePayroll(db,actor,{ key,action:undoAction(target),intent:{target,id},run:async(tx,bookId,actorId) => {
    const record = await evidence(tx,bookId,target,id)
    const [receipt] = await history(tx,bookId,target,undefined,undefined,id)
    if (!receipt?.canUndo) return conflict()
    await undoRows(tx,bookId,target,id,z.object({snapshots:z.array(snapshotSchema)}).parse(record).snapshots,actorId)
    return {id,audit:{target,id,...(target !== 'people' && {periodId:hoursPeriod(target) ?? target})} as Prisma.InputJsonObject}
  } })
}
