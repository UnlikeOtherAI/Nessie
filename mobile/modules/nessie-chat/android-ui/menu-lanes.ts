import type { MenuEntry } from '../catalogue.generated'

export const menuDepth = (entry: MenuEntry): number => Math.min(12, Math.max(0, entry.depth))

export const hasMenuLeading = (
  entry: MenuEntry,
  hasSymbol: (name: string | undefined) => boolean,
): boolean => hasSymbol(entry.icon) || entry.glyph != null || Boolean(entry.avatar)

/** Reserve the icon lane for actual siblings, including the rows without a mark. */
export function iconLanes(
  entries: readonly MenuEntry[],
  hasSymbol: (name: string | undefined) => boolean,
): Set<string> {
  const sections = new Map<string, { ids: string[]; withIcon: boolean }>()
  const parents: string[] = []
  let group = ''
  for (const entry of entries) {
    if (entry.kind === 'header') {
      parents.length = 0
      group = entry.id
      continue
    }
    const depth = menuDepth(entry)
    parents.length = depth
    const key = JSON.stringify([group, ...parents])
    parents[depth] = entry.id
    if (entry.kind !== 'row') continue
    const section = sections.get(key) ?? { ids: [], withIcon: false }
    section.ids.push(entry.id)
    section.withIcon ||= hasMenuLeading(entry, hasSymbol)
    sections.set(key, section)
  }
  return new Set([...sections.values()].flatMap(section => (section.withIcon ? section.ids : [])))
}
