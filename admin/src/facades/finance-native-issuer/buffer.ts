import { z } from 'zod'
import { FinanceNativeReceiptSchema } from '@nessie/schemas'
import { FinanceNativeIssuerStateSchema } from '@nessie/schemas/finance-native-operations'
import { IssuerFormSchema, issuerForm, type IssuerScope } from './model'
import { IssuerAttemptSchema, SeriesFormSchema, emptySeriesForm } from './attempts'

const Id = z.string().uuid()
export const IssuerBufferSchema = z.object({ scope: z.object({ organizationId: Id, teamId: Id,
  ledgerId: Id, issuerId: Id }).strict(), base: FinanceNativeIssuerStateSchema.nullable(),
  form: IssuerFormSchema, touched: z.array(z.string()).max(40), initialized: z.boolean(),
  series: SeriesFormSchema, submitted: IssuerFormSchema.nullable(), attempt: IssuerAttemptSchema.nullable(),
  receipt: FinanceNativeReceiptSchema.nullable(),
  history: z.array(z.object({ attempt: IssuerAttemptSchema,
    receipt: FinanceNativeReceiptSchema.nullable() }).strict()).max(100),
}).strict()
export type IssuerBuffer = z.infer<typeof IssuerBufferSchema>
export const emptyIssuerBuffer = (scope: IssuerScope): IssuerBuffer => ({ scope, base: null, form: issuerForm(null),
  touched: [], initialized: false, series: emptySeriesForm(), submitted: null,
  attempt: null, receipt: null, history: [] })
export const reviveIssuerBuffer = (input: unknown, scope: Pick<IssuerScope, 'organizationId' | 'teamId'>,
  ledgerId: string | null): IssuerBuffer | null => {
  const parsed = IssuerBufferSchema.safeParse(input)
  if (!parsed.success) return null
  const b = parsed.data
  if (b.scope.organizationId !== scope.organizationId || b.scope.teamId !== scope.teamId
    || ledgerId && b.scope.ledgerId !== ledgerId) return null
  if (b.base && (b.base.configuration.reference.organizationId !== scope.organizationId
    || b.base.configuration.reference.teamId !== scope.teamId
    || b.base.configuration.reference.issuerId !== b.scope.issuerId)) return null
  for (const attempt of [b.attempt, ...b.history.map(row => row.attempt)]) {
    if (!attempt) continue
    if (attempt.command.ledgerId !== b.scope.ledgerId) return null
    const ref = attempt.action === 'issuer.configure'
      ? attempt.command.configuration.reference : attempt.command.issuer
    if (ref.organizationId !== scope.organizationId || ref.teamId !== scope.teamId
      || ref.issuerId !== b.scope.issuerId) return null
  }
  if (b.touched.some(field => !(field in b.form))) return null
  return b
}
