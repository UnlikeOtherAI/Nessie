import { useTranslation } from 'react-i18next'
import { FamTab } from '@nessie/family-ui'

import type { NavigationItem } from '../../navigation/nav-items'

/**
 * One section in the sidebar or the phone tab bar: its icon and its word, and,
 * on Home and Chat, how much is waiting there.
 */
export const FamilyNavButton = ({ active, count = 0, item, onSelect }: {
  active: boolean
  /** What waits in the section; nothing is drawn for zero. */
  count?: number
  item: NavigationItem
  onSelect: (item: NavigationItem) => void
}) => {
  const { t } = useTranslation('family-shell')
  const Icon = item.icon
  return (
    <FamTab count={count} current={active} data-family-section={item.id} icon={<Icon className="family-nav-icon" />}
      onOpen={() => onSelect(item)}
      spoken={count > 0 ? t('navigation.waiting', { count, label: item.label }) : undefined}>
      {item.label}
    </FamTab>
  )
}
