import { createHash } from 'node:crypto'
import {
  CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
  CURRENT_FINANCE_TERMS_VERSION,
  FINANCE_TERMS_CANONICAL_PAYLOAD,
  FINANCE_TERMS_DOCUMENT,
  FinanceTermsDocumentSchema,
  type FinanceTermsDocument,
} from '@nessie/schemas/finance-terms'

export {
  CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
  CURRENT_FINANCE_TERMS_VERSION,
  FINANCE_TERMS_DOCUMENT,
}

export const computeFinanceTermsSha256 = (payload: string = FINANCE_TERMS_CANONICAL_PAYLOAD): string =>
  createHash('sha256').update(payload, 'utf8').digest('hex')

export const CURRENT_FINANCE_TERMS_SHA256 = computeFinanceTermsSha256()

const FROZEN_FINANCE_TERMS_DOCUMENT: FinanceTermsDocument = FinanceTermsDocumentSchema.parse({
  version: FINANCE_TERMS_DOCUMENT.version,
  effectiveDate: FINANCE_TERMS_DOCUMENT.effectiveDate,
  contentSha256: CURRENT_FINANCE_TERMS_SHA256,
  clauses: FINANCE_TERMS_DOCUMENT.clauses.map((clause) => ({ ...clause })),
})

export const getFinanceTermsDocument = (): FinanceTermsDocument => ({
  ...FROZEN_FINANCE_TERMS_DOCUMENT,
  clauses: FROZEN_FINANCE_TERMS_DOCUMENT.clauses.map((clause) => ({ ...clause })),
})
