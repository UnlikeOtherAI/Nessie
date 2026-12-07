import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { applySchema, checkSchema, choicesSchema, importTarget, inspectSchema, sourceSchema } from '@nessie/schemas/payroll-import'
import { payrollRules } from '../services/finance-payroll/access.js'
import { digest, missing } from '../services/finance-payroll/records.js'
import { importContext } from '../services/payroll-import/context.js'
import { evidence, history, previousMapping } from '../services/payroll-import/history.js'
import { guessMapping, defaultTotal, planImport } from '../services/payroll-import/preview.js'
import { readTable } from '../services/payroll-import/source.js'
import { applyImport, undoImport } from '../services/payroll-import/write.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const params = z.object({ target:importTarget }), empty = z.object({}).strict(), uuid = z.string().uuid().toLowerCase()
const rules = (target:string) => target === 'people' ? [payrollRules.peopleView,payrollRules.peopleCreate,payrollRules.peopleEdit]
  : [payrollRules.peopleView,payrollRules.runView,payrollRules.runEdit]
export function registerPayrollImport(app:FastifyInstance,deps:RouteDeps) {
  const base = '/api/finance/payroll/imports/:target', run = createFinanceNativeRouteBoundary(deps)
  for (const step of ['inspect','check','apply','undo'] as const) {
    app.post(base+'/'+step,(req,reply) => run(req,reply,true,async(actor,protect) => {
      const target = parse(params,req.params,reply)?.target
      if (!target || !parse(empty,req.query,reply)) return
      return protect(rules(target),async() => {
        if (step === 'apply') {
          const input = parse(applySchema,req.body,reply)
          if (input) return applyImport(deps.prisma,actor,target,input)
          return
        }
        if (step === 'undo') {
          const input = parse(z.object({key:uuid,id:uuid}).strict(),req.body,reply)
          if (input) return undoImport(deps.prisma,actor,target,input.key,input.id)
          return
        }
        const input = step === 'check' ? parse(checkSchema,req.body,reply) : parse(z.object({source:sourceSchema}).strict(),req.body,reply)
        if (!input) return
        const table = await readTable(input.source)
        return deps.prisma.$transaction(async tx => {
          const book = await tx.payrollBook.findUnique({where:{organizationId_teamId:{
            organizationId:actor.tenant.organizationId,teamId:actor.tenant.teamId!}},select:{id:true}})
          const ctx = await importContext(tx,book?.id,target)
          if ('choices' in input) return planImport(table,choicesSchema.parse(input.choices),ctx).preview
          const remembered = book && choicesSchema.shape.mapping.safeParse(await previousMapping(tx,
            book.id,target,digest(table.columns)))
          return inspectSchema.parse({columns:table.columns,rows:table.rows, total:target === 'people' ? null : defaultTotal(table),
            currency:ctx.currency, people:ctx.people.map(p => ({id:p.id,number:p.number})),
            mapping:remembered?.success ? remembered.data : guessMapping(table.columns,target === 'people'),
            duplicate:book ? (await history(tx,book.id,target,table.hash))[0] ?? null : null})
        },{isolationLevel:'RepeatableRead'})
      })
    }))
  }
  app.get(base+'/history',(req,reply) => run(req,reply,false,async(actor,protect) => {
    const target = parse(params,req.params,reply)?.target,
      query = parse(z.object({id:uuid.optional()}).strict(),req.query,reply)
    if (!target || !query) return
    return protect(rules(target),async() => {
      const book = await deps.prisma.payrollBook.findUnique({where:{organizationId_teamId:{
        organizationId:actor.tenant.organizationId,teamId:actor.tenant.teamId!}},select:{id:true}})
      if (!book) return query.id ? missing() : []
      if (!query.id) return history(deps.prisma,book.id,target)
      const source = z.object({source:sourceSchema}).parse(await evidence(deps.prisma,book.id,target,query.id)).source
      return {source}
    })
  }))
}
