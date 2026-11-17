import type { NavigationItem } from '../../navigation/nav-items'

/** One section in the rail or the phone tab bar: its icon and its word. */
export const FamilyNavButton = ({ active, item, onSelect }: {
  active: boolean
  item: NavigationItem
  onSelect: (item: NavigationItem) => void
}) => {
  const Icon = item.icon
  return (
    <button
      aria-current={active ? 'page' : undefined}
      className="family-nav-item"
      data-family-section={item.id}
      onClick={() => onSelect(item)}
      type="button"
    >
      <Icon className="family-nav-icon" />
      <span className="family-nav-label">{item.label}</span>
    </button>
  )
}
