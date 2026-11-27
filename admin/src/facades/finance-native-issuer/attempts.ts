import { z } from 'zod'
import { FinanceNativeSeriesCreateSchema, FinanceNativeReceiptSchema, sameFinanceNativeId, type FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'

export const IssuerAttemptSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('issuer.configure'), command: FinanceNativeIssuerSetupSchema }).strict(),
  z.object({ action: z.literal('series.create'), command: FinanceNativeSeriesCreateSchema }).strict(),
])
export type IssuerAttempt = z.infer<typeof IssuerAttemptSchema>
const canonical = (value: unknown): string => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype)
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':'
      + canonical((value as Record<string, unknown>)[key])).join(',') + '}'
  throw new TypeError('Non-JSON Finance command')
}
export const issuerAttemptHash = async (attempt: IssuerAttempt): Promise<string> => {
  const parsed = IssuerAttemptSchema.parse(attempt)
  const bytes = new TextEncoder().encode(canonical({ commitmentVersion: 'finance-native-command-v1',
    contractVersion: 1, action: parsed.action, command: parsed.command }))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
}
export const validateIssuerReceipt = async (attempt: IssuerAttempt, input: unknown): Promise<FinanceNativeReceipt> => {
  const receipt = FinanceNativeReceiptSchema.parse(input)
  const resultId = attempt.action === 'issuer.configure' ? attempt.command.configuration.reference.issuerId
    : attempt.command.seriesId
  if (!sameFinanceNativeId(receipt.key, attempt.command.key)
    || !sameFinanceNativeId(receipt.ledgerId, attempt.command.ledgerId)
    || receipt.action !== attempt.action || !sameFinanceNativeId(receipt.resultId, resultId)
    || receipt.inputHash !== await issuerAttemptHash(attempt))
    throw new Error('Finance receipt does not match the retained attempt')
  return receipt
}
export const SeriesFormSchema = z.object({ kind: z.enum(['', 'invoice', 'credit']),
  prefix: z.string().max(2000), firstNumber: z.string().max(100) }).strict()
export type SeriesForm = z.infer<typeof SeriesFormSchema>
export const emptySeriesForm = (): SeriesForm => ({ kind: '', prefix: '', firstNumber: '' })
export const createSeriesAttempt = (ledgerId: string,
  issuer: z.infer<typeof FinanceNativeSeriesCreateSchema>['issuer'], form: SeriesForm): IssuerAttempt => ({
  action: 'series.create', command: FinanceNativeSeriesCreateSchema.parse({ contractVersion: 1,
    key: crypto.randomUUID(), ledgerId, seriesId: crypto.randomUUID(), issuer, kind: form.kind,
    prefix: form.prefix, firstNumber: form.firstNumber, numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY }),
})
