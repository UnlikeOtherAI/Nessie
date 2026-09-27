import type { TaskPriority } from '../../../../facades/tasks/hooks'
import i18n from '../../../../i18n/i18n'

// Priority presentation shared by the card chip and the detail dialog control.
export const PRIORITY_ORDER: TaskPriority[] = ['low', 'medium', 'high', 'urgent']

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
}

// Signal-bar icon tint per level — a blue → green → orange → red ramp, all via
// theme tokens (no raw colours). Used by the card glyph and the dialog control.
export const PRIORITY_SIGNAL: Record<TaskPriority, string> = {
  low: 'text-[color:var(--info)]',
  medium: 'text-[color:var(--success)]',
  high: 'text-[color:var(--warning)]',
  urgent: 'text-[color:var(--danger)]',
}

// Deadlines are date-only, stored as UTC midnight; format and compare in UTC so
// the displayed day never drifts with the viewer's timezone.
export const formatTaskDate = (
  iso: string,
  options: Intl.DateTimeFormatOptions,
): string | null => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString(i18n.resolvedLanguage ?? i18n.language ?? 'en-GB', {
    ...options,
    timeZone: 'UTC',
  })
}

export const formatDueDate = (iso: string): string =>
  formatTaskDate(iso, { month: 'short', day: 'numeric' }) ?? ''

export const isOverdue = (iso: string): boolean => iso.slice(0, 10) < new Date().toISOString().slice(0, 10)

// <input type="date"> works in YYYY-MM-DD; the record carries a full ISO string.
export const toDateInputValue = (iso: string | null): string => (iso ? iso.slice(0, 10) : '')

export const fromDateInputValue = (value: string): string | null =>
  value ? new Date(`${value}T00:00:00.000Z`).toISOString() : null
