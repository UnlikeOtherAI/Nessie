import type { FeedItem } from './channel-feed'

/** The first bounded divider precedes the transcript so prepend anchors a message. */
export const FeedDateDivider = ({ item, collapsed, onToggle }: {
  item: Extract<FeedItem, { kind: 'date' }>
  collapsed: boolean
  onToggle: (key: string) => void
}) => <div className="admin-date-sep">
  <button data-feed-date-key={`date:${item.key}`} aria-expanded={!collapsed} className="admin-date-pill admin-date-pill-button"
    onClick={() => onToggle(item.key)} type="button">
    {item.label}
    <svg className={['h-3 w-3 flex-shrink-0 transition-transform', collapsed ? '-rotate-90' : ''].join(' ')}
      fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
      <path d="M19 9l-7 7-7-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>
</div>
