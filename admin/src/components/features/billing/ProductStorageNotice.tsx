import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useProductAccess } from '../../../facades/billing/product-access'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { Notice } from '../../primitives/Notice'

/** One functional storage notice reused beside chat uploads and Documents. */
export const ProductStorageNotice = () => {
  const { t } = useTranslation('billing')
  const access = useProductAccess()
  const capability = useUoaBillingCapability()
  const value = access.data
  if (!value || value.availability !== 'available') return null
  const full = value.storageExpansionSetupRequired && value.storageUsedBytes !== null
    && value.storageCapacityBytes !== null && BigInt(value.storageUsedBytes) >= BigInt(value.storageCapacityBytes)
  if (!full && value.uploads !== 'restricted') return null
  return <Notice tone="warning" size="sm" data-testid="product-storage-notice">
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1">{t(full ? 'productAccess.storageFull' : 'productAccess.storageRestricted')}</p>
      {capability.data?.canManageBilling ? <Link className="admin-button admin-button-secondary"
        to="/admin/billing">{t('productAccess.storageSetup')}</Link> : null}
    </div>
  </Notice>
}
