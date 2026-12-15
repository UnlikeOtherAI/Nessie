import type { CatalogOperation, ToolCatalogResult } from './tool-catalog.js'

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0

/**
 * Literal retrieval over already-authorized metadata, using search terms the
 * model explicitly supplies. This never interprets a person's message, selects
 * a tool for them, activates schemas, or grants authority.
 */
export const searchCatalogOperations = (
  operations: readonly CatalogOperation[],
  args: Record<string, unknown>,
  activeIds: ReadonlySet<string>,
): ToolCatalogResult => {
  if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 240)) {
    return { success: false, correctable: true, output: 'Use a query of at most 240 characters.' }
  }
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
  const terms = [...new Set(query.split(/[\s,;_\-]+/u).filter(Boolean))]
  const scoped = operations.filter(entry =>
    (typeof args.capabilityId !== 'string' || entry.capabilityId === args.capabilityId)
    && (typeof args.groupId !== 'string' || entry.groupId === args.groupId))
  // A single operation-shaped keyword is an ID or name fragment. Splitting
  // it into independent terms floods the page with unrelated sibling tools.
  const identifier = /^[a-z0-9]+(?:_[a-z0-9]+)+$/u.test(query)
  const literal = identifier ? new RegExp(`(?<![a-z0-9_])${query}(?![a-z0-9_])`, 'u') : null
  const exact = identifier && scoped.find(entry => entry.descriptor.toolName.toLowerCase() === query)
  const ranked = (exact ? [exact] : scoped).map(entry => {
    const label = `${entry.descriptor.toolName} ${entry.summary}`.toLowerCase()
    const detail = entry.descriptor.description.toLowerCase()
    if (literal) {
      const fragment = `_${query}_`
      if (`_${entry.descriptor.toolName.toLowerCase()}_`.includes(fragment)
        || (entry.sourceToolName && `_${entry.sourceToolName.toLowerCase()}_`.includes(fragment))) {
        return { entry, score: 2 }
      }
      return { entry, score: Number(literal.test(label) || literal.test(detail)) }
    }
    const score = terms.reduce((total, term) => total + (label.includes(term) ? 2 : detail.includes(term) ? 1 : 0),
      query && label.includes(query) ? terms.length * 3 : 0)
    return { entry, score }
  }).filter(item => terms.length === 0 || item.score > 0)
    .sort((a, b) => b.score - a.score || compare(a.entry.descriptor.toolName, b.entry.descriptor.toolName))
  const cursor = Number.isInteger(args.cursor) && Number(args.cursor) >= 0 ? Number(args.cursor) : 0
  const page: Array<{ kind: 'operation'; id: string; capabilityId: string; groupId?: string;
    summary: string; schemaBytes: number; schemaTokens: number; active: boolean }> = []
  const envelope = (next: number) => ({
    ...(typeof args.capabilityId === 'string' ? { capabilityId: args.capabilityId } : {}),
    ...(typeof args.groupId === 'string' ? { groupId: args.groupId } : {}),
    operations: page, matchCount: ranked.length, nextCursor: next < ranked.length ? next : null,
    advice: identifier && !ranked.length
      ? 'No authorized operation in this scope has that ID. If the exact ID is required, report it unavailable. '
        + 'For a broader task, search with separate keywords.'
      : 'Load selected exact IDs together in operationIds; full descriptions and schemas appear after load. '
      + 'Search other terms if needed; these matches are not the whole capability.',
  })
  let next = cursor
  while (next < ranked.length && page.length < 20) {
    const entry = ranked[next]!.entry
    const descriptor = entry.descriptor
    const item = { kind: 'operation' as const, id: descriptor.toolName, capabilityId: entry.capabilityId,
      ...(entry.groupId ? { groupId: entry.groupId } : {}),
      summary: entry.summary.length > 200 ? `${entry.summary.slice(0, 197)}...` : entry.summary,
      schemaBytes: bytes(descriptor),
      schemaTokens: Math.ceil(`${descriptor.toolName}: ${descriptor.description} ${JSON.stringify(descriptor.inputSchema)}`.length / 4),
      active: activeIds.has(descriptor.toolName) }
    page.push(item)
    if (bytes(envelope(next + 1)) > 8_000) { page.pop(); break }
    next += 1
  }
  if (!page.length && next < ranked.length) {
    return { success: false, correctable: true, output: 'This operation index entry exceeds the result budget.' }
  }
  return { success: true, output: JSON.stringify(envelope(next)), matchCount: ranked.length }
}
