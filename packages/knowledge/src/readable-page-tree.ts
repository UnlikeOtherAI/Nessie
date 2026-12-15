import type { KnowledgePageRecord } from './types.js'

/** Hidden child ids/counts and private metadata ordering cannot survive a filtered tree. */
export const readablePageTree = <T extends KnowledgePageRecord>(pages: readonly T[]): T[] => {
  const ids = new Set(pages.map(page => page.id))
  const result = pages.map(page => 'childPageIds' in page && Array.isArray(page.childPageIds)
    ? { ...page, childPageIds: page.childPageIds.filter((id: unknown) => typeof id === 'string' && ids.has(id)) }
    : page)
  if (!pages.some(page => page.publishedReadOnly)) return result
  return result.sort((left, right) => (left.parentPageId ?? '').localeCompare(right.parentPageId ?? '')
    || left.position - right.position || left.title.localeCompare(right.title) || left.id.localeCompare(right.id))
}
