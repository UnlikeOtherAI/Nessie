import type { FinanceTermsLanguage } from '@nessie/schemas/finance-terms'

const all = ['finance', 'terms'] as const
export const financeTermsKeys = {
  all,
  status: [...all, 'status'] as const,
}

export const financeTermsStatusKey = (
  userId: string | undefined,
  organizationId: string | undefined,
  language: FinanceTermsLanguage = 'en',
) => [...financeTermsKeys.status, userId ?? 'anonymous', organizationId ?? 'none', language] as const
