import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { EmptyState } from '../../shared/EmptyState'
import { QueryState } from '../../shared/QueryState'
import { useCustomerLinks } from '../../../facades/comms-crm/hooks'

export const CustomerContextPanel = ({
  conversationId,
  canLink,
}: { conversationId: string; canLink: boolean }) => {
  const { t } = useTranslation('commsCrm')
  const links = useCustomerLinks(conversationId)
  const chooser = `/comms/customers?conversationId=${encodeURIComponent(conversationId)}`
  return <section className="grid gap-3" aria-label={t('context.title')}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold text-[var(--tx)]">{t('context.title')}</h2>
      {canLink ? <Link className="text-sm" to={chooser}>{t('context.link')}</Link> : null}
    </div>
    <QueryState query={links} loadingLabel={t('loading')} errorLabel={t('context.unavailable')}>
      {() => links.data?.links.length ? <div className="grid gap-2">
        {links.data.links.map((row) => row.status === 'ready'
          ? <Link className="admin-card block p-3" key={row.id}
            to={`/comms/customers/${row.customer.key.provider}/${encodeURIComponent(row.customer.key.teamId)}/${encodeURIComponent(row.customer.key.recordId)}?conversationId=${encodeURIComponent(conversationId)}`}>
            <span className="font-medium text-[var(--tx)]">{row.customer.displayName}</span>
            {row.customer.companyLabel ? <span className="ml-2 text-sm text-[var(--tx2)]">{row.customer.companyLabel}</span> : null}
          </Link>
          : <p className="text-sm text-[var(--tx2)]" key={row.id}>{t('context.restricted')}</p>)}
      </div> : <EmptyState action={canLink ? <Link to={chooser}>{t('context.find')}</Link> : undefined}>
        {t('context.empty')}
      </EmptyState>}
    </QueryState>
  </section>
}
