export type ReportReference = { index: number; title: string; url: string }

export const citationNumbers = (text: string): number[] => [...new Set(
  [...text.matchAll(/\[(#?\d+(?:\s*[,;]\s*#?\d+)*)\]/g)]
    .flatMap((match) => match[1]!.split(/\s*[,;]\s*/).map((value) => Number(value.replace('#', '')))),
)]

/** DeepWater writes numbered references, never array-position citation identities. */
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
    const entry = /^\s*\[(\d+)\]\s+(.+)$/.exec(line)
    if (!entry) continue
    const body = entry[2]!
    const field = [...body.matchAll(/\s[—–-]\s+(https?:\/\/\S+)/g)].at(-1)
    if (!field?.[1]) continue
    const index = Number(entry[1])
    const url = field[1].replace(/[·.,;]+$/, '')
    if (!result.has(index)) result.set(index, { index, title: body.slice(0, field.index).trim(), url })
  }
  return result
}

/** This is provenance, never inferred from a title, label or document prose. */
export const isDeepWaterReport = (metadata: Record<string, unknown> | null): boolean => {
  const marker = metadata?.deepWaterReport
  return typeof marker === 'object' && marker !== null
    && 'runId' in marker && typeof marker.runId === 'string'
    && 'reportFileId' in marker && typeof marker.reportFileId === 'string'
}
