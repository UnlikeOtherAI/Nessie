import type { KnowledgePageRecord } from './hooks'

export const BULK_DOWNLOAD_MAX_ITEMS = 500
export const BULK_DOWNLOAD_MAX_BYTES = 60 * 1024 * 1024

/** Each archive segment is portable and cannot escape its selected folder. */
export const exportName = (title: string): string => {
  const safe = Array.from(title.normalize('NFC')).slice(0, 120).map(char => char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char)
    ? '_' : char).join('').replace(/[. ]+$/u, '')
  if (!safe || safe === '.' || safe === '..') return 'Document'
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(safe) ? `_${safe}` : safe
}

/** Keep the extension usable when two exports receive the same name. */
export const uniqueExportPath = (path: string, used: Set<string>): string => {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  const extension = dot > slash + 1 ? path.slice(dot) : ''
  const base = extension ? path.slice(0, -extension.length) : path
  let candidate = path
  let suffix = 1
  while (used.has(candidate.toLowerCase())) candidate = `${base} (${++suffix})${extension}`
  used.add(candidate.toLowerCase())
  return candidate
}

export type ExportEntry = { page: KnowledgePageRecord; directory: string }

/** The fresh entitled listing supplies descendants; no cached body enters an export. */
export const exportEntries = (pages: KnowledgePageRecord[], ids: readonly string[]): ExportEntry[] => {
  const byId = new Map(pages.map(page => [page.id, page]))
  const selected = new Set(ids)
  const entries: ExportEntry[] = []
  const visited = new Set<string>()
  const used = new Set<string>()
  const visit = (page: KnowledgePageRecord, directory: string): void => {
    if (page.status === 'archived' || page.transfer) throw new Error('Selection changed')
    if (visited.has(page.id)) throw new Error('Invalid folder hierarchy')
    visited.add(page.id)
    if (visited.size > BULK_DOWNLOAD_MAX_ITEMS) throw new RangeError('export-size')
    const path = uniqueExportPath(`${directory}${exportName(page.title)}`, used)
    entries.push({ page, directory: path })
    if (page.kind === 'folder') {
      for (const child of pages.filter(row => row.parentPageId === page.id)) visit(child, `${path}/`)
    }
  }
  for (const id of selected) {
    const page = byId.get(id)
    if (!page || page.status === 'archived' || page.transfer) throw new Error('Selection changed')
    let parent = page.parentPageId
    const ancestors = new Set<string>()
    while (parent && !selected.has(parent)) {
      if (ancestors.has(parent)) throw new Error('Invalid folder hierarchy')
      ancestors.add(parent)
      parent = byId.get(parent)?.parentPageId ?? null
    }
    if (!parent) visit(page, '')
  }
  if (entries.length === 0) throw new Error('Empty selection')
  return entries
}

