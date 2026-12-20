import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { applySchema, checkSchema, choicesSchema, importTarget, inspectSchema, sourceSchema, hoursPeriod } from '@nessie/schemas/payroll-import'
import { requireUnrestrictedPayroll } from '../services/payroll-setup/approvals.js'
import { financeBookKeyWhere } from '../services/finance-entities/scope.js'
import { payrollRules } from '../services/finance-payroll/access.js'
import { digest, missing } from '../services/finance-payroll/records.js'
import { importContext } from '../services/payroll-import/context.js'
import { evidence, history, previousMapping } from '../services/payroll-import/history.js'
import { guessMapping, defaultTotal, planImport } from '../services/payroll-import/preview.js'
import { readTable } from '../services/payroll-import/source.js'
import { applyImport, undoImport, validateImportSubjects } from '../services/payroll-import/write.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const params = z.object({ target:importTarget }), empty = z.object({}).strict(), uuid = z.string().uuid().toLowerCase()
const inspectInput = z.object({source:sourceSchema, employerId:uuid.optional()}).strict()
const rules = (target:string) => hoursPeriod(target)
  ? [payrollRules.peopleView, payrollRules.peopleEdit, payrollRules.runView, payrollRules.runEdit]
  : target === 'people' ? [payrollRules.peopleView,payrollRules.peopleCreate,payrollRules.peopleEdit]
  : [payrollRules.peopleView,payrollRules.runView,payrollRules.runEdit]
async function unrestricted<T>(db: PrismaClient, actor: AuthorizedActionContext, work: () => Promise<T>) {
  const team = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const check = () => requireUnrestrictedPayroll(db, team, actor.actor.actorId)
  await check()
  try { return await work() } finally { await check() }
}

export function registerPayrollImport(app:FastifyInstance,deps:RouteDeps) {
  const base = '/api/v1/finance/payroll/imports/:target', run = createFinanceNativeRouteBoundary(deps)
  for (const step of ['inspect','check','apply','undo'] as const) {
    app.post(base+'/'+step,(req,reply) => run(req,reply,true,async(actor,protect) => {
      const target = parse(params,req.params,reply)?.target
      if (!target || !parse(empty,req.query,reply)) return
      return protect(rules(target),() => unrestricted(deps.prisma,actor,async() => {
        if (step === 'apply') {
          const input = parse(applySchema,req.body,reply)
          if (input) return applyImport(deps.prisma, actor, target, input,
            deps.uoaAssuranceResolver, deps.payrollRosterTransport)
          return
        }
        if (step === 'undo') {
          const input = parse(z.object({key:uuid,id:uuid}).strict(),req.body,reply)
          if (input) return undoImport(deps.prisma,actor,target,input.key,input.id)
          return
        }
        const input = step === 'check' ? parse(checkSchema,req.body,reply) : parse(inspectInput,req.body,reply)
        if (!input) return
        const choices = 'choices' in input ? choicesSchema.parse(input.choices) : undefined
        if (choices) await validateImportSubjects(deps.prisma, actor, target, choices,
          deps.uoaAssuranceResolver, deps.payrollRosterTransport)
        const table = await readTable(input.source)
        return deps.prisma.$transaction(async tx => {
          const book = await tx.payrollBook.findUnique({
            where: financeBookKeyWhere({ organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }),
            select: { id: true },
          })
          const employerId = choices ? choices.employerId : inspectInput.parse(input).employerId
          const ctx = await importContext(tx,book?.id,target,employerId)
          if (choices) return planImport(table,choices,ctx).preview
          const remembered = book && choicesSchema.shape.mapping.safeParse(await previousMapping(tx,
            book.id,target,digest(table.columns)))
          return inspectSchema.parse({columns:table.columns,rows:table.rows, total:target === 'people' || hoursPeriod(target) ? null : defaultTotal(table),
            currency:ctx.currency, people:ctx.people.map(p => ({id:p.id,number:p.number})),
            mapping:remembered?.success ? remembered.data : guessMapping(table.columns,target === 'people', !!hoursPeriod(target)),
            duplicate:book ? (await history(tx,book.id,target,table.hash,employerId))[0] ?? null : null})
        },{isolationLevel:'RepeatableRead'})
      }))
    }))
  }
  app.get(base+'/history',(req,reply) => run(req,reply,false,async(actor,protect) => {
    const target = parse(params,req.params,reply)?.target,
      query = parse(z.object({id:uuid.optional()}).strict(),req.query,reply)
    if (!target || !query) return
    return protect(rules(target),() => unrestricted(deps.prisma,actor,async() => {
      const book = await deps.prisma.payrollBook.findUnique({
        where: financeBookKeyWhere({ organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }),
        select: { id: true },
      })
      if (!book) return query.id ? missing() : []
      if (!query.id) return history(deps.prisma,book.id,target)
      const source = z.object({source:sourceSchema}).parse(await evidence(deps.prisma,book.id,target,query.id)).source
      return {source}
    }))
  }))
}
