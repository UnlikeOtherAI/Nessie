import { Pill } from '../../primitives/Pill'
import { formatRelativeTime } from '../../../i18n/formatters'

export const RowTitle = ({ value }: { value: string }) => <span className="truncate">{value}</span>
export const RowPreview = ({ value }: { value: string }) => <span>{value}</span>
export const RelativeTime = ({ timestamp, locale }: { timestamp: string; locale: string }) =>
  <span className="text-xs text-[color:var(--tx3)]">{formatRelativeTime(timestamp, locale)}</span>
export const RowUnreadBadge = ({ count }: { count: number }) =>
  <Pill height="control" radius="capsule" size="sm" tone="accent">{count}</Pill>
