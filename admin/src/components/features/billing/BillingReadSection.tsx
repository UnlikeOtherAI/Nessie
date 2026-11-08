import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingOrganisationSectionV1 } from '@unlikeotherai/billing-statement-protocol'

/** A confirmed read, a reconciliation hold, or a retryable source failure. */
export const BillingReadSection = <T,>({ title, section, retry, refreshing, children }: {
  title: string
  section: BillingOrganisationSectionV1<T>
  retry: () => void
  refreshing: boolean
  children: (data: T) => ReactNode
}) => {
  const { t } = useTranslation('billing')
  if (section.state === 'confirmed') return <>{children(section.data)}</>
  return <section className="grid gap-2" role={section.state === 'unavailable' ? 'alert' : 'status'}>
    <h2 className="admin-section-heading">{title}</h2>
    <p className="text-sm text-[color:var(--tx2)]">{section.message}</p>
    {section.state === 'unavailable' && <button className="admin-button admin-button-secondary justify-self-start"
      disabled={refreshing} onClick={retry} type="button">{t('cycles.retry')}</button>}
  </section>
}
