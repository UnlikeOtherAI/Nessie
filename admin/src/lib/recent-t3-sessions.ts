import type { T3SessionList } from '@nessie/schemas'

export const localThreadUrl = (environmentId: string, threadId: string) =>
  'https://app.t3.codes/threads/' + encodeURIComponent(environmentId) + '/'
  + encodeURIComponent(threadId).replaceAll('.', '%2E')

export const recentT3Sessions = (lists: readonly T3SessionList[], limit = 10) => {
  const combined = lists.flatMap(list => list.enabled && list.available && !list.serviceOnly && list.snapshot
    ? list.snapshot.rows.map(row => ({
        ...row, machine: list.label, url: localThreadUrl(list.snapshot!.environmentId, row.id),
      })) : [])
  combined.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
    || left.url.localeCompare(right.url))
  const seen = new Set<string>()
  return combined.filter(row => {
    if (seen.has(row.url)) return false
    seen.add(row.url)
    return true
  }).slice(0, limit)
}
