import { Link, useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { COMMS_QUEUE_WIDTH, CommsQueue } from '../components/features/comms/CommsQueue'
import { CommsReader } from '../components/features/comms/CommsReader'
import { CustomerContextPanel } from '../components/features/comms/CustomerContextPanel'
import { useCommsConversation } from '../facades/comms/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useOptionalColumnFit } from '../navigation/useOptionalColumnFit'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'

const QUEUE_WIDTH = COMMS_QUEUE_WIDTH
const MIN_READER_WIDTH = 448
const CUSTOMER_CONTEXT_WIDTH = 300

/**
 * The Inbox: the queue, the open conversation beside it when the page's own
 * allocation holds both readably, and the customer's context beside them only
 * when all three fit. A portrait tablet keeps its split shell but shows the
 * queue or the reader, each with a route Back
 * (docs/navigation/stacks-and-layout.md §5).
 */
export const CommsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const { pathname, search } = useLocation()
  const layout = useNavigationLayout()
  const navigation = usePhoneNavigation()
  const columnFit = useOptionalColumnFit(QUEUE_WIDTH + MIN_READER_WIDTH)
  const customerContextOpen = Boolean(id && pathname.endsWith('/client'))
  const contextDetail = useCommsConversation(customerContextOpen ? id : undefined)
  const adjacentReader = layout === 'split' && columnFit.fits === true
  const inlineCustomerContext = adjacentReader
    && (columnFit.width ?? 0) >= QUEUE_WIDTH + MIN_READER_WIDTH + CUSTOMER_CONTEXT_WIDTH
  const showQueue = !id || adjacentReader
  const readerOnly = Boolean(id && !adjacentReader)
  if (customerContextOpen && !inlineCustomerContext && id) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
        <ScreenHeader
          backLabel={t('reader.title')}
          onBack={layout === 'split' ? () => navigation?.performRouteBack() : undefined}
          title={t('reader.customerDetails')}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <CustomerContextPanel
            canLink={contextDetail.data?.conversation.permissions.canAssign ?? false}
            conversationId={id}
          />
        </div>
      </div>
    )
  }
  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={columnFit.ref}>
      <ScreenHeader
        backLabel={t('navigation.inbox')}
        onBack={layout === 'split' && readerOnly ? () => navigation?.performRouteBack() : undefined}
        singleLayoutOnly={!readerOnly}
        title={id ? t('reader.title') : t('navigation.inbox')}
      />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? <CommsQueue pinned={adjacentReader} selectedId={id} /> : null}
        {id ? <CommsReader id={id} key={id} /> : adjacentReader ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : null}
        {customerContextOpen && id ? (
          <aside className="relative w-[300px] shrink-0 overflow-y-auto border-l border-[color:var(--sep)] bg-[color:var(--panel)] p-4">
            <Link
              className="admin-button admin-button-secondary admin-button-compact mb-3"
              to={`/comms/conversations/${encodeURIComponent(id)}${search}`}
            >
              {t('reader.closeCustomerDetails')}
            </Link>
            <CustomerContextPanel
              canLink={contextDetail.data?.conversation.permissions.canAssign ?? false}
              conversationId={id}
            />
          </aside>
        ) : null}
      </div>
    </div>
  )
}
