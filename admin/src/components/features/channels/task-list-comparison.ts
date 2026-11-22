import type { TaskPriority } from '../../../facades/tasks/hooks'

type ComparableTicket = { id: string; title: string | null; purpose?: string | null; priority: TaskPriority }
const priorityRank = { urgent: 0, high: 1, medium: 2, low: 3 }

export const compareTicketRows = <T extends ComparableTicket>(
  rows: T[], filter: string, sort: 'original' | 'priority' | 'title',
  shortlist: readonly string[], onlyShortlist: boolean, locale: string,
): T[] => {
  const text = filter.trim().toLocaleLowerCase(locale)
  const visible = rows.filter(task => (!onlyShortlist || shortlist.includes(task.id))
    && (!text || (task.title ?? task.purpose)?.toLocaleLowerCase(locale).includes(text)))
  if (sort === 'priority') visible.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority])
  if (sort === 'title') visible.sort((a, b) => (a.title ?? a.purpose ?? '').localeCompare(b.title ?? b.purpose ?? '', locale))
  return visible
}

export const readShortlist = (stored: string | null, taskIds: readonly string[]): string[] => {
  try {
    const value: unknown = stored && JSON.parse(stored)
    return Array.isArray(value) ? taskIds.filter(id => value.includes(id)) : []
  } catch {
    return []
  }
}
