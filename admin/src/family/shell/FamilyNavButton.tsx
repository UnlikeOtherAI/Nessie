import { useTranslation } from 'react-i18next'

import { UnreadBadge } from '../../components/primitives/UnreadBadge'
import type { NavigationItem } from '../../navigation/nav-items'

/**
 * One section in the rail or the phone tab bar: its icon and its word, and,
 * on Home and Chat, how much is waiting there (the shared unread badge).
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
    <button
      aria-current={active ? 'page' : undefined}
      aria-label={count > 0 ? t('navigation.waiting', { count, label: item.label }) : undefined}
      className="family-nav-item"
      data-family-section={item.id}
      onClick={() => onSelect(item)}
      type="button"
    >
      <Icon className="family-nav-icon" />
      <span className="family-nav-label">{item.label}</span>
      {count > 0 ? (
        <span aria-hidden="true" className="family-nav-count" data-testid={`${item.id}-count`}>
          <UnreadBadge value={count} />
        </span>
      ) : null}
    </button>
  )
}
