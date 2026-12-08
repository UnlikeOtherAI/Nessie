import { z } from 'zod'

const id = z.string().uuid().toLowerCase()
export const importTarget = z.union([id, z.literal('people'), z.string().startsWith('hours-')
  .refine(value => id.safeParse(value.slice(6)).success).transform(value => value.toLowerCase())])
export const hoursTarget = (runId: string) => 'hours-' + runId
export const hoursPeriod = (target: string) => target.startsWith('hours-') ? target.slice(6) : undefined
export const hoursFields = ['number', 'date', 'normalHours', 'extraHours', 'ignore'] as const
export const payFields = ['number', 'currency', 'gross', 'tax', 'insurance', 'employer', 'net', 'earned', 'deducted', 'ignore'] as const
export const peopleFields = ['number', 'payslipName', 'effective', 'job', 'country', 'currency', 'frequency', 'base', 'ignore'] as const
export const fieldSchema = z.enum([...payFields, 'payslipName', 'date', 'normalHours', 'extraHours', 'effective', 'job', 'country', 'frequency', 'base'])
export type ImportField = z.infer<typeof fieldSchema>
export const sourceSchema = z.object({
  name: z.string().trim().min(1).max(120).regex(/^[^/\\\p{Cc}\p{Cf}]+$/u),
  bytes: z.string().min(4).max(349528).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict()
export type ImportSource = z.infer<typeof sourceSchema>
const row = z.number().int().min(2).max(202)
const decision = z.object({ row, skip: z.boolean().optional(), create: z.boolean().optional(), employee: id.optional(),
  payslipName: z.string().max(160).optional(), uoaSubject: z.string().min(1).max(160).optional(),
  cells: z.record(z.string().regex(/^(0|[1-9][0-9]?)$/), z.string().max(250)).optional() }).strict()
  .refine(item => (!item.uoaSubject && item.payslipName === undefined)
    || (item.create === true && !item.skip && !item.employee))
export const choicesSchema = z.object({ employerId: id.optional(), mapping: z.array(fieldSchema).min(1).max(32),
  decisions: z.array(decision).max(200), total: row.nullable() }).strict()
export type ImportChoices = z.infer<typeof choicesSchema>
export const receiptSchema = z.object({ id, name: z.string(), date: z.string(),
  count: z.number(), undone: z.boolean(), canUndo:z.boolean(),
  undoBlocked: z.enum(['usedInRun', 'laterRecords', 'runClosed', 'entryChanged']).optional() })
export const inspectSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())),
  mapping: choicesSchema.shape.mapping, total: row.nullable(), people: z.array(z.object({ id, number: z.string() })),
  duplicate: receiptSchema.nullable(), currency: z.string().nullable() })
export type Inspection = z.infer<typeof inspectSchema>
export const previewSchema = z.object({ token: z.string().nullable(), rows: z.array(z.object({
  row, number: z.string(), status: z.enum(['ready','skip','unmatched','missingName','memberInUse','repeat','invalid','currency','net','terms','create','existingDay','repeatDay']),
  actual: z.string().optional(), expected: z.string().optional(),
})), totals: z.array(z.object({ column: z.string(), actual: z.string(), expected: z.string() })) })
export type Preview = z.infer<typeof previewSchema>
export const checkSchema = z.object({ source: sourceSchema, choices: choicesSchema }).strict()
export const applySchema = checkSchema.extend({ key: id, token: z.string().regex(/^[a-f0-9]{64}$/) })
