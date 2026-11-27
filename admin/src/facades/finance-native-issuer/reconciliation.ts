import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { issuerAttemptHash, type IssuerAttempt } from './attempts'
import type { FinanceNativeIssuerState } from '@nessie/schemas/finance-native-operations'

/** Server proof is rechecked against the exact retained intent and freshly read canonical issuer. */
export const validateIssuerSetupRejection = async (attempt: IssuerAttempt, input: unknown,
  ledgerId: string, issuer: FinanceNativeIssuerState) => {
  const value = FinanceNativeSetupReconciliationSchema.parse(input)
  if (attempt.action !== 'issuer.configure' || value.status !== 'namespace_rejected'
    || value.original.key !== attempt.command.key || value.original.ledgerId !== attempt.command.ledgerId
    || value.original.inputHash !== await issuerAttemptHash(attempt)
    || value.canonical.ledgerId !== ledgerId
    || value.canonical.issuerId !== issuer.configuration.reference.issuerId
    || value.canonical.configurationVersion !== issuer.configuration.reference.configurationVersion)
    throw new Error('Finance setup rejection does not match original and current issuer')
  return value
}
