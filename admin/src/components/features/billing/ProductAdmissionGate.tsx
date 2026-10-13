import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useProductAccess } from '../../../facades/billing/product-access'
import { Notice } from '../../primitives/Notice'

/** The same signed team can be rechecked after capacity returns; no invitation is rewritten. */
export const ProductAdmissionGate = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('billing')
  const access = useProductAccess()
  if (access.data?.membership !== 'waiting') return <>{children}</>
  return <main className="grid min-h-full place-items-center p-[var(--page-gutter)]">
    <Notice tone="info" data-testid="seat-waiting-screen">
      <div className="grid gap-3">
        <h1 className="text-lg font-semibold">{t('productAccess.waitingTitle')}</h1>
        <p>{t('productAccess.waitingBody')}</p>
        <button type="button" className="admin-button admin-button-primary justify-self-start"
          disabled={access.isFetching} onClick={() => { void access.refetch() }}>{t('productAccess.checkSeats')}</button>
      </div>
    </Notice>
  </main>
}
