import type { FinanceSession } from './finance-records'

/** Sales invoices and their corrective documents share one reference namespace. */
export const documentReferenceClash = (session: FinanceSession, reference: string, id?: string): boolean => {
  const key = reference.trim().toUpperCase()
  return Object.values(session.records.business.invoices).some(row => row.id !== id
    && !(row.deleted && row.status === 'draft') && row.reference.trim().toUpperCase() === key)
    || Object.values(session.records.business.credits).some(row => row.id !== id
      && row.reference.trim().toUpperCase() === key)
}
