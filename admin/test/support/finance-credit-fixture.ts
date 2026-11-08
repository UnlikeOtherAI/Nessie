import type { FinanceSession } from '../../src/components/features/finance/finance-records'
import type { InvoiceId } from '../../src/components/features/finance/business-model'
import { commitCreditDocument, prepareCreditDocument } from '../../src/components/features/finance/credit-documents'

export const creditedInvoiceFixture = (session: FinanceSession, amount: number,
  id: InvoiceId = 'inv014'): FinanceSession => commitCreditDocument(session,
  prepareCreditDocument(session, session.records.business.invoices[id]!, amount, 'Reviewed credit'))
