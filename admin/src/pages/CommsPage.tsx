import { Link, useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { CommsQueue } from '../components/features/comms/CommsQueue'
import { CommsReader } from '../components/features/comms/CommsReader'
import { CustomerContextPanel } from '../components/features/comms/CustomerContextPanel'
import { useCommsConversation } from '../facades/comms/hooks'
import { useNavigationLayout } from '../navigation/mobile-shell'

/**
 * The Inbox: the queue, the open conversation beside it on a wide layout, and
 * the customer's context beside or over that.
 */
export const CommsPage = () => {
  const { t } = useTranslation('comms')
  const { id } = useParams<{ id: string }>()
  const { pathname, search } = useLocation()
  const layout = useNavigationLayout()
  const customerContextOpen = Boolean(id && pathname.endsWith('/client'))
  const contextDetail = useCommsConversation(customerContextOpen ? id : undefined)
  const showQueue = !id || layout === 'split'
  if (customerContextOpen && layout === 'single' && id) {
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        <ScreenHeader singleLayoutOnly title={t('reader.customerDetails')} />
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
    <div className="flex h-full min-h-0 w-full flex-col">
      <ScreenHeader singleLayoutOnly title={id ? t('reader.title') : t('navigation.inbox')} />
      <div className="relative flex min-h-0 flex-1">
        {showQueue ? <CommsQueue selectedId={id} /> : null}
        {id ? <CommsReader id={id} key={id} /> : layout === 'split' ? (
          <div className="flex flex-1 items-center justify-center text-sm text-[color:var(--tx3)]">{t('queue.selectConversation')}</div>
        ) : null}
        {customerContextOpen && id ? (
          <aside className="absolute inset-y-0 right-0 z-[var(--layer-stack)] w-[min(360px,100%)] overflow-y-auto border-l border-[color:var(--sep)] bg-[color:var(--panel)] p-4 shadow-xl xl:relative xl:z-auto xl:w-[300px] xl:shrink-0 xl:shadow-none">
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
