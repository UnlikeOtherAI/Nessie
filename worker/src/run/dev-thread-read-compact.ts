import type { linkedThreadLog } from '@nessie/mcp-manage'

const COMPACT_TEXT_LIMIT = 400
const COMPACT_MESSAGE_LIMIT = 6_000

const summarizeJsonToolStatus = (raw: string): string | null => {
  if (!raw.startsWith('{') || !raw.includes('"toolName"')) return null
  try {
    const parsed = JSON.parse(raw) as { toolName?: unknown; output?: unknown }
    if (typeof parsed.toolName !== 'string') return null
    const summaryParts = [`tool=${parsed.toolName}`]
    if (parsed.output && typeof parsed.output === 'object' && !Array.isArray(parsed.output)) {
      const out = parsed.output as Record<string, unknown>
      for (const key of ['number', 'state', 'headSha', 'mergeability', 'url', 'status']) {
        if (out[key] !== undefined && out[key] !== null) summaryParts.push(`${key}=${String(out[key])}`)
      }
    }
    return summaryParts.join(' ').slice(0, COMPACT_TEXT_LIMIT)
  } catch {
    return null
  }
}

export const compactLogEntries = (
  entries: Awaited<ReturnType<typeof linkedThreadLog>>['entries'],
  verbose: boolean,
) => verbose ? entries : entries.map((entry) => {
  if (entry.kind === 'assistant' || entry.kind === 'user') {
    if (entry.text.length <= COMPACT_MESSAGE_LIMIT) return entry
    return { ...entry, text: `${entry.text.slice(0, COMPACT_MESSAGE_LIMIT)}…`, truncated: true }
  }
  if (entry.kind === 'tool') {
    const trimmed = entry.text.length > COMPACT_TEXT_LIMIT
    const text = trimmed ? `${entry.text.slice(0, COMPACT_TEXT_LIMIT)}…` : entry.text
    // Never duplicate `text` inside `tool.output` on compact agent reads.
    const tool = entry.tool ? { ...entry.tool, output: null } : null
    return { ...entry, text, truncated: entry.truncated || trimmed, tool }
  }
  const summarized = entry.text.length > COMPACT_TEXT_LIMIT ? summarizeJsonToolStatus(entry.text) : null
  if (summarized !== null) {
    return { ...entry, text: `${summarized} (pass verbose:true for full payload)`, truncated: true }
  }
  if (entry.text.length > COMPACT_TEXT_LIMIT) {
    return { ...entry, text: `${entry.text.slice(0, COMPACT_TEXT_LIMIT)}…`, truncated: true }
  }
  return entry
})
