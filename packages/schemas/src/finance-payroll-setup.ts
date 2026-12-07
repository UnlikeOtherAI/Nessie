import { z } from 'zod'

const id = z.string().uuid().toLowerCase()
const date = z.string().date()
const text = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}\p{Cf}]*$/u)
const name = text(160).min(1)
const revision = z.number().int().nonnegative()
export const EmployerDetailsSchema = z.object({
  legalName: name, registration: text(240), provider: text(160), bankFormat: text(100),
  frequency: z.enum(['monthly', 'weekly']), payDay: z.number().int().min(1).max(31),
  monthOffset: z.union([z.literal(0), z.literal(1)]), weekend: z.enum(['previous', 'next', 'unchanged']),
}).strict().refine(value => value.frequency !== 'weekly' || value.payDay <= 7 && value.monthOffset === 0)
export const PayrollSettingsSchema = z.object({
  secondApprover: z.boolean(), differencePercent: z.number().int().min(0).max(100),
  regularItems: z.array(z.object({ name, kind: z.enum(['earning', 'deduction', 'employerLiability']) }).strict()).max(100),
}).strict()
export const defaultPayrollSettings = { secondApprover: true, differencePercent: 10, regularItems: [] }
export const PayrollSetupCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('employer'), country: z.string().regex(/^[A-Z]{2}$/), details: EmployerDetailsSchema, effectiveOn: date }).strict(),
  z.object({ action: z.literal('details'), employerId: id, expectedRevision: revision, details: EmployerDetailsSchema, effectiveOn: date }).strict(),
  z.object({ action: z.literal('department'), employerId: id, name, costCode: text(64).min(1) }).strict(),
  z.object({ action: z.literal('archiveDepartment'), departmentId: id, replacementId: id.nullable() }).strict(),
  z.object({ action: z.literal('settings'), expectedRevision: revision, effectiveOn: date, settings: PayrollSettingsSchema }).strict(),
])
export const PayrollSetupRequestSchema = z.object({ key: id, command: PayrollSetupCommandSchema }).strict()
export const PayrollSetupWorkspaceSchema = z.object({
  organizationId: id, teamId: id, today: date, canEdit: z.boolean(),
  revision, settings: PayrollSettingsSchema, versions: z.array(z.object({ revision,
    effectiveOn: date, settings: PayrollSettingsSchema })),
  employers: z.array(z.object({ id, country: z.string(), people: z.number(), revision,
    versions: z.array(z.object({ revision, effectiveOn: date, details: EmployerDetailsSchema })),
    departments: z.array(z.object({ id, name, costCode: z.string(), people: z.number() })),
  })),
})
export type PayrollSetupCommand = z.infer<typeof PayrollSetupCommandSchema>
export type PayrollSetupWorkspace = z.infer<typeof PayrollSetupWorkspaceSchema>

export const PayrollRoleSchema = z.enum(['manager', 'approver', 'setup', 'accountant'])
export type PayrollRole = z.infer<typeof PayrollRoleSchema>
const departments = z.array(id).max(1000).refine(ids => new Set(ids).size === ids.length).nullable()
const roleSet = z.array(PayrollRoleSchema).max(4).refine(values => new Set(values).size === values.length)
export const PayrollAssignmentSchema = z.object({ roles: roleSet, departmentIds: departments }).strict()
  .refine(value => value.roles.includes('approver') || value.departmentIds === null)
const assignmentInput = z.union([PayrollAssignmentSchema,
  z.object({ role: PayrollRoleSchema.nullable(), departmentIds: departments }).strict()
    .refine(value => value.role === 'approver' || value.departmentIds === null)
    .transform(value => ({ roles: value.role ? [value.role] : [], departmentIds: value.departmentIds }))])
export const PayrollRoleChangeSchema = z.object({ organizationId: id, teamId: id, userId: id,
  previous: assignmentInput, assignment: assignmentInput }).strict()
export const payrollSelfAssignmentHeader = 'x-nessie-payroll-self-assignment'
export const PayrollRolesWorkspaceSchema = z.object({ organizationId: id, teamId: id, available: roleSet,
  departments: z.array(z.object({ id, name: z.string() }).strict()),
  members: z.array(z.object({ userId: id, displayName: z.string().nullable(),
    selfAssignable: roleSet.optional(), assignment: PayrollAssignmentSchema }).strict()),
}).strict()
