import { PlatformSkillCategorySchema, type PlatformSkillCategoryRecord } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { createPageContinuation } from '../pagination/continuation'

/** Both category selectors need the complete ordered taxonomy before editing. */
export const readSkillCategories = async (api: ApiClient, path: string) => {
  const rows: PlatformSkillCategoryRecord[] = []
  const continuation = createPageContinuation()
  let cursor: string | undefined
  do {
    const page = await api.getPage(path + '?' + new URLSearchParams({ limit: '50',
      ...(cursor ? { cursor } : {}) }), PlatformSkillCategorySchema.array())
    cursor = continuation(page.meta)
    rows.push(...page.data)
  } while (cursor)
  return rows.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
}
