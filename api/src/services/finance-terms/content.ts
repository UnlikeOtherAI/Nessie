import { createHash } from 'node:crypto'
import {
  CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
  CURRENT_FINANCE_TERMS_VERSION,
  FINANCE_TERMS_CANONICAL_PAYLOAD,
  FINANCE_TERMS_CANONICAL_PAYLOADS,
  FINANCE_TERMS_DOCUMENT,
  FINANCE_TERMS_DOCUMENTS,
  FinanceTermsDocumentSchema,
  resolveFinanceTermsLanguage,
  type FinanceTermsDocument,
  type FinanceTermsLanguage,
} from '@nessie/schemas/finance-terms'

export {
  CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
  CURRENT_FINANCE_TERMS_VERSION,
  FINANCE_TERMS_DOCUMENT,
  FINANCE_TERMS_DOCUMENTS,
  resolveFinanceTermsLanguage,
}

export const computeFinanceTermsSha256 = (payload: string = FINANCE_TERMS_CANONICAL_PAYLOAD): string =>
  createHash('sha256').update(payload, 'utf8').digest('hex')

export const CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE: Record<FinanceTermsLanguage, string> = {
  en: computeFinanceTermsSha256(FINANCE_TERMS_CANONICAL_PAYLOADS.en),
  cs: computeFinanceTermsSha256(FINANCE_TERMS_CANONICAL_PAYLOADS.cs),
}

export const CURRENT_FINANCE_TERMS_SHA256 = CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.en

export const ACTIVE_FINANCE_TERMS_SHA256_LIST: readonly string[] = [
  CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.en,
  CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.cs,
]

const FROZEN_DOCUMENTS: Record<FinanceTermsLanguage, FinanceTermsDocument> = {
  en: FinanceTermsDocumentSchema.parse({
    ...FINANCE_TERMS_DOCUMENTS.en,
    contentSha256: CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.en,
    clauses: FINANCE_TERMS_DOCUMENTS.en.clauses.map((clause) => ({ ...clause })),
  }),
  cs: FinanceTermsDocumentSchema.parse({
    ...FINANCE_TERMS_DOCUMENTS.cs,
    contentSha256: CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.cs,
    clauses: FINANCE_TERMS_DOCUMENTS.cs.clauses.map((clause) => ({ ...clause })),
  }),
}

export const getFinanceTermsDocument = (locale?: string | null): FinanceTermsDocument => {
  const lang = resolveFinanceTermsLanguage(locale)
  const doc = FROZEN_DOCUMENTS[lang]
  return {
    ...doc,
    clauses: doc.clauses.map((clause) => ({ ...clause })),
  }
}
