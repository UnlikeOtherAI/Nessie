export type ReportReference = { index: number; title: string; url: string }

export const citationNumbers = (text: string): number[] => [...new Set(
  [...text.matchAll(/\[(#?\d+(?:\s*[,;]\s*#?\d+)*)\]/g)]
    .flatMap((match) => match[1]!.split(/\s*[,;]\s*/).map((value) => Number(value.replace('#', '')))),
)].filter((number) => Number.isSafeInteger(number) && number > 0)

/** Untrusted report links may open web pages, never app routes, credentials or executable schemes. */
export const researchWebUrl = (value: string | null | undefined): string | null => {
  if (!value || !/^https?:\/\//i.test(value) || /\s/.test(value)) return null
  if ([...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? value : null
  } catch {
    return null
  }
}

// The canonical document converter escapes prose punctuation, including bare
// URLs, and emits imported auto-links as [escaped label](destination).
const unescapeMarkdown = (value: string): string => value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1')

const referenceTarget = (field: string): { url: string; length: number } | null => {
  const link = /^\[(?:\\.|[^\]\\])*\]\((?:<([^<>]+)>|(\S+?))(?: "(?:\\.|[^"\\])*")?\)(?=\s|$)/.exec(field)
  const autolink = /^<(https?:\/\/[^<>]+)>(?=\s|$)/i.exec(field)
  const bare = /^\S*/.exec(field)?.[0] ?? ''
  const target = link?.[1] ?? link?.[2] ?? autolink?.[1] ?? bare
  const url = researchWebUrl(unescapeMarkdown(target))
  return url ? { url, length: link?.[0].length ?? autolink?.[0].length ?? bare.length } : null
}

const REFERENCE_START = /^(?:\[(\d+)\]|\\\[(\d+)\\\])\s+/

const readReferenceLine = (line: string, result: Map<number, ReportReference>): void => {
  let remaining = line.trimStart()
  while (remaining) {
    const entry = REFERENCE_START.exec(remaining)
    if (!entry) return
    const body = remaining.slice(entry[0].length)
    // Stop at the first separator that leads to a link: a dissertation's
    // reference list can arrive as one very long line.
    let field: { index: number; end: number; target: { url: string; length: number } } | null = null
    for (const match of body.matchAll(/\s[—–-]\s+/g)) {
      const end = match.index + match[0].length
      const target = referenceTarget(body.slice(end))
      if (target) {
        field = { index: match.index, end, target }
        break
      }
    }
    if (!field) return
    const index = Number(entry[1] ?? entry[2])
    if (Number.isSafeInteger(index) && index > 0 && !result.has(index)) {
      result.set(index, {
        index, title: unescapeMarkdown(body.slice(0, field.index).trim()), url: field.target.url,
      })
    }
    // Water separates references with soft newlines. The canonical HTML model
    // collapses those to spaces; keep reading numbered entries after the URL.
    const suffix = body.slice(field.end + field.target.length)
    const next = /\s+(?=(?:\[\d+\]|\\\[\d+\\\])\s+)/.exec(suffix)
    remaining = next ? suffix.slice(next.index + next[0].length) : ''
  }
}

/** DeepWater writes numbered references, never array-position citation identities.
 * Accept both original Markdown and the read-only projection of edited HTML.
 */
export const reportReferences = (markdown: string): Map<number, ReportReference> => {
  const result = new Map<number, ReportReference>()
  let fence: { char: string; length: number } | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (marker) {
      const sequence = marker[1]!
      if (!fence) fence = { char: sequence[0]!, length: sequence.length }
      else if (sequence[0] === fence.char && sequence.length >= fence.length && !marker[2]!.trim()) fence = null
      continue
    }
    if (fence || /^(?: {4}|\t)/.test(line)) continue
    readReferenceLine(line, result)
  }
  return result
}

/** This is provenance, never inferred from a title, label or document prose. */
export const isDeepWaterReport = (metadata: Record<string, unknown> | null): boolean => {
  return [metadata?.deepWaterReport, metadata?.deepWaterSummary].some((marker) =>
    typeof marker === 'object' && marker !== null && !Array.isArray(marker)
    && 'runId' in marker && typeof marker.runId === 'string' && marker.runId.trim().length > 0
    && 'reportFileId' in marker && typeof marker.reportFileId === 'string' && marker.reportFileId.trim().length > 0)
}
