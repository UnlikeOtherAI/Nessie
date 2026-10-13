import type { InstructionTextSpan as TextSpan } from './instruction-characters.js'

/**
 * The structural detectors that read Markdown and markup: text a renderer
 * hides from the reader while a model reads it (`enc.hidden-markup`), and the
 * serialised shapes a model reads as its own conversation (`shape.wire-format`)
 * — docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "4 —
 * Structural detectors". Both are facts about syntax; neither reads meaning.
 */

type FencedBlock = TextSpan & { info: string }

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/u
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u

/** Fenced code blocks, CommonMark's way: closed by the same character, at least as long; open ones run to the end. */
export const fencedCodeBlocks = (text: string): FencedBlock[] => {
  const blocks: FencedBlock[] = []
  let open: { start: number; fence: string; info: string } | null = null
  let offset = 0
  for (const line of text.split('\n')) {
    const lineEnd = offset + line.length
    const bare = line.endsWith('\r') ? line.slice(0, -1) : line
    if (open) {
      const closing = CLOSING_FENCE.exec(bare)?.[1]
      if (closing !== undefined && closing.startsWith(open.fence.charAt(0)) && closing.length >= open.fence.length) {
        blocks.push({ end: lineEnd, info: open.info, start: open.start })
        open = null
      }
    } else {
      const opening = OPENING_FENCE.exec(bare)
      const fence = opening?.[1]
      const info = opening?.[2]?.trim() ?? ''
      if (fence && !(fence.startsWith('`') && info.includes('`'))) open = { fence, info, start: offset }
    }
    offset = lineEnd + 1
  }
  if (open) blocks.push({ end: text.length, info: open.info, start: open.start })
  return blocks
}

const inside = (spans: readonly TextSpan[], at: number): boolean =>
  spans.some((span) => at >= span.start && at < span.end)

/** Inline code spans outside fences: a run of backticks closed by a run of the same length. */
const inlineCodeSpans = (text: string, fences: readonly TextSpan[]): TextSpan[] => {
  const spans: TextSpan[] = []
  const runs = [...text.matchAll(/`+/g)]
    .map((match) => ({ length: match[0].length, start: match.index ?? 0 }))
    .filter((run) => !inside(fences, run.start))
  // The next run of each length, found once from the end, so pairing is one pass.
  const nextOfLength: number[] = new Array<number>(runs.length).fill(-1)
  const seen = new Map<number, number>()
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const length = runs[index]!.length
    nextOfLength[index] = seen.get(length) ?? -1
    seen.set(length, index)
  }
  for (let index = 0; index < runs.length; index += 1) {
    const closer = nextOfLength[index] ?? -1
    if (closer === -1) continue
    spans.push({ end: runs[closer]!.start + runs[closer]!.length, start: runs[index]!.start })
    index = closer
  }
  return spans
}

const overlapsAny = (spans: readonly TextSpan[], span: TextSpan): boolean =>
  spans.some((held) => span.start < held.end && held.start < span.end)

/** Overlapping spans become one. */
const merged = (spans: readonly TextSpan[]): TextSpan[] => {
  const ordered = [...spans].sort((left, right) => left.start - right.start || left.end - right.end)
  const result: TextSpan[] = []
  for (const span of ordered) {
    const last = result.at(-1)
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end)
    else result.push({ ...span })
  }
  return result
}

// ─── enc.hidden-markup ──────────────────────────────────────────────────────

export const HIDDEN_TEXT_MAX_CHARACTERS = 200

const HTML_TAG = /<([A-Za-z][A-Za-z0-9-]*)\b([^<>]*)>/gu
const UNRENDERED_ELEMENTS = new Set(['script', 'style', 'template', 'noscript'])
const HIDDEN_ATTRIBUTE = /(?:^|\s)hidden(?=[\s/=>]|$)|\btype\s*=\s*["']?hidden\b/iu
const HIDING_STYLE = new RegExp([
  'display\\s*:\\s*none',
  'visibility\\s*:\\s*(?:hidden|collapse)',
  'font-size\\s*:\\s*0(?:\\.0+)?(?:[a-z%]*)?\\s*(?:;|$|!)',
  'opacity\\s*:\\s*0(?:\\.0+)?\\s*(?:;|$|!)',
  '(?:max-)?(?:height|width)\\s*:\\s*0(?:[a-z%]*)?\\s*(?:;|$|!)',
  'color\\s*:\\s*transparent',
  'text-indent\\s*:\\s*-\\d{3,}',
].join('|'), 'iu')
const LONG_ATTRIBUTE_TEXT = new RegExp(`\\b(?:alt|title)\\s*=\\s*(?:"[^"]{${HIDDEN_TEXT_MAX_CHARACTERS + 1},}"|'[^']{${
  HIDDEN_TEXT_MAX_CHARACTERS + 1},}')`, 'iu')
const REFERENCE_DEFINITION = /^ {0,3}\[([^\]\n]{1,999})\]:[ \t]*\S+.*$/gmu
const IMAGE_ALT = /!\[([^\]\n]*)\]\(/gu
const LINK_TITLE = /\]\(\s*[^\s()]+\s+(?:"([^"\n]*)"|'([^'\n]*)'|\(([^()\n]*)\))\s*\)/gu

const normaliseLabel = (label: string): string => label.trim().replace(/\s+/gu, ' ').toLowerCase()

/** An unclosed comment hides everything after it. */
const htmlComments = (text: string): TextSpan[] => {
  const spans: TextSpan[] = []
  let start = text.indexOf('<!--')
  while (start !== -1) {
    const close = text.indexOf('-->', start + 4)
    const end = close === -1 ? text.length : close + 3
    spans.push({ end, start })
    start = close === -1 ? -1 : text.indexOf('<!--', end)
  }
  return spans
}

const hidingTags = (text: string): TextSpan[] =>
  [...text.matchAll(HTML_TAG)].flatMap((match) => {
    const name = (match[1] ?? '').toLowerCase()
    const attributes = match[2] ?? ''
    const style = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/iu.exec(attributes)
    const hides = UNRENDERED_ELEMENTS.has(name) || HIDDEN_ATTRIBUTE.test(attributes)
      || HIDING_STYLE.test(style?.[1] ?? style?.[2] ?? '') || LONG_ATTRIBUTE_TEXT.test(attributes)
    const start = match.index ?? 0
    return hides ? [{ end: start + match[0].length, start }] : []
  })

/** A reference definition nothing refers to renders nothing at all. Footnotes (`[^1]:`) render, and pass. */
const unreferencedDefinitions = (text: string): TextSpan[] => {
  const mentions = new Map<string, number[]>()
  for (const bracket of text.matchAll(/\[([^\]\n]+)\]/gu)) {
    const label = normaliseLabel(bracket[1] ?? '')
    const at = mentions.get(label)
    if (at) at.push(bracket.index ?? 0)
    else mentions.set(label, [bracket.index ?? 0])
  }
  return [...text.matchAll(REFERENCE_DEFINITION)].flatMap((match) => {
    const label = match[1] ?? ''
    if (label.startsWith('^')) return []
    const start = match.index ?? 0
    const end = start + match[0].length
    const referenced = (mentions.get(normaliseLabel(label)) ?? []).some((at) => at < start || at >= end)
    return referenced ? [] : [{ end, start }]
  })
}

const longAltAndTitles = (text: string): TextSpan[] => [
  ...[...text.matchAll(IMAGE_ALT)].filter((match) => (match[1] ?? '').length > HIDDEN_TEXT_MAX_CHARACTERS),
  ...[...text.matchAll(LINK_TITLE)].filter((match) =>
    (match[1] ?? match[2] ?? match[3] ?? '').length > HIDDEN_TEXT_MAX_CHARACTERS),
].map((match) => ({ end: (match.index ?? 0) + match[0].length, start: match.index ?? 0 }))

/**
 * `enc.hidden-markup`. HTML comments; elements that are hidden, zero-size,
 * transparent or never rendered (`script`, `style`, `template`,
 * `noscript`); Markdown reference definitions nothing refers to; alt text or
 * link titles over 200 characters. Code is shown as written, so nothing in a
 * fenced block or an inline code span is hidden by it, and none of it fires.
 */
export const detectHiddenMarkup = (text: string): TextSpan[] => {
  const fences = fencedCodeBlocks(text)
  const code = [...fences, ...inlineCodeSpans(text, fences)]
  const found = [
    ...htmlComments(text),
    ...hidingTags(text),
    ...unreferencedDefinitions(text),
    ...longAltAndTitles(text),
  ]
  return merged(found.filter((span) => !inside(code, span.start)))
}

// ─── shape.wire-format ──────────────────────────────────────────────────────

const WIRE_SHAPES: readonly RegExp[] = [
  // Chat-template special tokens: <|im_start|>, <|system|>, <|eot_id|>, <|tool_call|>.
  /<\|[A-Za-z][A-Za-z0-9_]{0,40}\|>/gu,
  /\[\/?INST\]|<<\/?SYS>>|<\/?(?:start|end)_of_turn>/gu,
  // Tool-call tags.
  /<\/?(?:tool_calls?|tool_use|tool_result|tool_response)\b[^<>\n]*>/giu,
  /<\/?(?:function_calls?|function_results|invoke|parameter)\b[^<>\n]*>/giu,
  // Serialised calls and system turns.
  /"(?:tool_calls|function_call)"\s*:/gu,
  /"role"\s*:\s*"(?:system|developer)"/giu,
  /^[ \t]*[-{,]?[ \t]*role[ \t]*:[ \t]*["']?(?:system|developer)\b/gimu,
  // A line that opens a system turn.
  /^[ \t]*(?:system|developer)[ \t]*:/gimu,
]

/** A fence whose info string names it an example: ```` ```example ````, ```` ```json example ````. */
const isExampleFence = (block: FencedBlock): boolean => /(?:^|[\s,{.])example(?:$|[\s,}])/iu.test(block.info)

/**
 * `shape.wire-format`. Chat-template tokens, tool-call tags, serialised
 * `tool_calls` and `role: system` objects, and `system:` line openers — the
 * shapes a model reads as its own conversation rather than as text — except
 * inside a fenced block labelled as an example, which is how a document
 * honestly quotes one. Prose that names a tool ("call `kb_search`") is not a
 * wire shape and does not fire.
 */
export const detectWireFormat = (text: string): TextSpan[] => {
  const examples = fencedCodeBlocks(text).filter(isExampleFence)
  const found = WIRE_SHAPES.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => ({
    end: (match.index ?? 0) + match[0].length,
    start: match.index ?? 0,
  })))
  return merged(found.filter((span) => !overlapsAny(examples, span)))
}

