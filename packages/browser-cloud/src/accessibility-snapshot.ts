/** Private projection metadata, computed from the complete CDP tree before bounds. */
export type AccessibilitySnapshotMetadata = { snapshotExcluded?: boolean; snapshotName?: string }
type AXNode = Record<string, unknown>
const holder = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? value as Record<string, unknown> : {}
const editable = (node: AXNode): boolean => holder(node.role).value === 'textbox'
  || (Array.isArray(node.properties) && node.properties.some((property: unknown) => {
    const item = holder(property)
    return item.name === 'editable' && ['plaintext', 'richtext'].includes(String(holder(item.value).value))
  }))

/** Never infer privacy from page strings: ancestry and AX name provenance decide. */
export const accessibilitySnapshotMetadata = (entries: unknown[]): Map<unknown, AccessibilitySnapshotMetadata> => {
  const nodes = entries.map(holder)
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const editing = new Set(nodes.filter(editable).map((node) => node.nodeId))
  const excluded = new Set<unknown>()
  const contaminated = new Set<unknown>(editing)
  for (const node of nodes) {
    const visited = new Set<unknown>()
    let parent = node.parentId
    while (parent !== undefined && !visited.has(parent)) {
      visited.add(parent)
      if (editing.has(parent)) excluded.add(node.nodeId)
      parent = byId.get(parent)?.parentId
    }
    // A truncated/malformed ancestry must not expose an inherited editable text leaf.
    if (editing.has(node.nodeId) && ['StaticText', 'InlineTextBox'].includes(String(holder(node.role).value))) {
      excluded.add(node.nodeId)
    }
    if (editing.has(node.nodeId)) {
      for (const ancestor of visited) contaminated.add(ancestor)
    }
  }
  const privateDomIds = new Set(nodes.filter((node) => editing.has(node.nodeId) || excluded.has(node.nodeId))
    .map((node) => node.backendDOMNodeId).filter((id) => typeof id === 'number'))
  const result = new Map<unknown, AccessibilitySnapshotMetadata>()
  for (const node of nodes) {
    if (excluded.has(node.nodeId)) { result.set(node.nodeId, { snapshotExcluded: true }); continue }
    const sources = holder(node.name).sources
    const unsafe = (contaminated.has(node.nodeId) && (!Array.isArray(sources) || sources.length === 0))
      || (Array.isArray(sources) && sources.some((source: unknown) => {
        const item = holder(source)
      if (item.superseded === true || holder(item.value).value === undefined) return false
      if (item.type === 'contents' && contaminated.has(node.nodeId)) return true
      return [item.value, item.attributeValue, item.nativeSourceValue].some((value) => {
        const related = holder(value).relatedNodes
        return Array.isArray(related) && related.some((entry: unknown) => {
          const id = holder(entry).backendDOMNodeId
          return typeof id === 'number' && privateDomIds.has(id)
        })
      })
    }))
    if (unsafe) result.set(node.nodeId, { snapshotName: '' })
  }
  return result
}
