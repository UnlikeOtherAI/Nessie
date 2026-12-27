import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { CountryFlag } from '../../../shared/CountryFlag'

/**
 * Says whose books a page shows, when the team keeps books for more than one business.
 * The switcher itself is on the Finance home.
 */
export function FinanceBusinessLine() {
  const { t } = useTranslation('finance')
  const { activeEntity, hasMultiple } = useActiveFinanceEntity()
  if (!hasMultiple || !activeEntity) return null
  return <p
    className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm text-[color:var(--tx2)]"
    data-finance-business={activeEntity.slug}
    data-nessie-private
  >
    <CountryFlag country={activeEntity.countryCode} />
    <span className="min-w-0 [overflow-wrap:anywhere]">{t('entities.business')}: <bdi>{activeEntity.name}</bdi></span>
  </p>
}
