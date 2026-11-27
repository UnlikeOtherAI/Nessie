import { withInvoiceRoute } from '../components/features/finance/invoice-identity'
import { useParams, useSearchParams } from 'react-router-dom'
import { FinanceMockScreen } from '../components/features/finance/FinanceMockScreen'
import { useFinanceMock } from '../components/features/finance/mock-store'
import navigation from '../components/features/finance/data/navigation.json'
import { resolveFinanceDestination } from '../components/features/finance/finance-transition'
import { withReceiptRoute } from '../components/features/finance/receipt-route'
import { withRetailRoute } from '../components/features/finance/retail-route'

export const FinancePreviewPage = ({ allowCatalog = false }: { allowCatalog?: boolean }) => {
  const { screen } = useParams<{ screen: string }>()
  const [params] = useSearchParams()
  const readNumber = (key: string): number | undefined => {
    const value = Number(params.get(key))
    return Number.isInteger(value) && value > 0 && value <= 1000000 ? value : undefined
  }
  const requestedPage = readNumber('page')
  const requestedSize = readNumber('limit')
  const stored = useFinanceMock()
  const invoiceId = params.get('invoice') ?? undefined
  const receiptId = params.get('receipt') ?? undefined
  const sourceId = params.get('source') ?? undefined
  const sourcePage = readNumber('sourcePage')
  const movementId = params.get('movement') ?? undefined, scheduleId = params.get('schedule') ?? undefined
  const reportSourceId = params.get('reportSource') ?? undefined
  const retailAccountId = params.get('retailAccount') ?? undefined
  const retailReceiptId = params.get('retailReceipt') ?? undefined
  const snapshot = withRetailRoute(withReceiptRoute(withInvoiceRoute(stored, invoiceId), receiptId, movementId,
    scheduleId, sourceId, sourcePage === undefined ? undefined : sourcePage - 1),
    retailAccountId, retailReceiptId)
  const { menuScreen } = snapshot
  const home = (navigation.destinations as Record<string, Record<string, string>>)[menuScreen]?.overview ?? 'overview'
  const target = screen ?? home
  const catalog = target.startsWith('review_') && target !== 'review_queue'
  const screenId = catalog && !allowCatalog ? 'not_found' : resolveFinanceDestination(target, snapshot)
  return <FinanceMockScreen screenId={screenId} invoiceId={invoiceId} receiptId={receiptId}
    reportSourceId={reportSourceId}
    sourceId={sourceId} sourcePage={sourcePage === undefined ? undefined : sourcePage - 1}
    retailAccountId={retailAccountId} retailReceiptId={retailReceiptId}
    movementId={movementId} scheduleId={scheduleId}
    page={requestedPage ? requestedPage - 1 : undefined}
    pageSize={requestedSize ? Math.min(requestedSize, 100) : undefined} />
}
