import { z } from 'zod'
import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { FinanceNativeReceiptSchema } from '@nessie/schemas'
import { FinanceNativeIssuerStateSchema } from '@nessie/schemas/finance-native-operations'
import { IssuerFormSchema, issuerForm, type IssuerScope } from './model'
import { IssuerAttemptSchema, SeriesFormSchema, emptySeriesForm } from './attempts'

const Id = z.string().uuid()
export const IssuerBufferSchema = z.object({ scope: z.object({ organizationId: Id, teamId: Id,
  ledgerId: Id, issuerId: Id }).strict(), base: FinanceNativeIssuerStateSchema.nullable(),
  form: IssuerFormSchema, touched: z.array(z.string()).max(120), initialized: z.boolean(),
  series: SeriesFormSchema, submitted: IssuerFormSchema.nullable(), attempt: IssuerAttemptSchema.nullable(),
  receipt: FinanceNativeReceiptSchema.nullable(),
  history: z.array(z.object({ attempt: IssuerAttemptSchema,
    receipt: FinanceNativeReceiptSchema.nullable(),
    rejection: FinanceNativeSetupReconciliationSchema.options[1].optional() }).strict()).max(100),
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
    || ledgerId && b.scope.ledgerId !== ledgerId
      && b.attempt?.action !== 'issuer.configure') return null
  if (b.base && (b.base.configuration.reference.organizationId !== scope.organizationId
    || b.base.configuration.reference.teamId !== scope.teamId
    || b.base.configuration.reference.issuerId !== b.scope.issuerId)) return null
  for (const { attempt, rejection } of [{ attempt: b.attempt, rejection: undefined }, ...b.history]) {
    if (!attempt) continue
    const sameLedger = attempt.command.ledgerId === b.scope.ledgerId
    const rebound = rejection?.original.key === attempt.command.key
      && rejection.original.ledgerId === attempt.command.ledgerId
      && rejection.canonical.ledgerId === b.scope.ledgerId
    if (!sameLedger && !rebound) return null
    const ref = attempt.action === 'issuer.configure'
      ? attempt.command.configuration.reference : attempt.command.issuer
    if (ref.organizationId !== scope.organizationId || ref.teamId !== scope.teamId
      || ref.issuerId !== b.scope.issuerId && !rebound) return null
  }
  if (b.touched.some(field => !(field in b.form))) return null
  return b
}
