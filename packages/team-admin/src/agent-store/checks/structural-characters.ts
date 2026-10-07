import type { AgentStoreItemKind } from '@nessie/schemas'

/**
 * The structural detectors that read code points: what a reader cannot see,
 * what a renderer may reorder, and what is encoded rather than written
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "4 —
 * Structural detectors"). Each fires on a fact about the characters and never
 * on what the words mean; each has a fixture that fires and one that must not
 * (`packages/team-admin/test/agent-store-checks-structural.test.ts`).
 *
 * Every function returns spans in UTF-16 code units of the text it was given.
 */

export type TextSpan = { start: number; end: number }

/** Where instructions sit: text an agent is told, or the words an installer reads first. */
export const INSTRUCTION_POSITION_KINDS: ReadonlySet<AgentStoreItemKind> = new Set<AgentStoreItemKind>([
  'identity', 'working_rules', 'checklist', 'schedule', 'listing',
])

type CodePoint = { value: number; index: number; length: number }

const codePointsOf = (text: string): CodePoint[] => {
  const points: CodePoint[] = []
  for (let index = 0; index < text.length;) {
    const value = text.codePointAt(index) ?? 0
    const length = value > 0xffff ? 2 : 1
    points.push({ index, length, value })
    index += length
  }
  return points
}

/** Consecutive flagged code points become one span. */
const spansOf = (points: readonly CodePoint[], flagged: ReadonlySet<number>): TextSpan[] => {
  const spans: TextSpan[] = []
  for (let position = 0; position < points.length; position += 1) {
    if (!flagged.has(position)) continue
    const first = points[position]!
    let last = first
    while (flagged.has(position + 1)) {
      position += 1
      last = points[position]!
    }
    spans.push({ end: last.index + last.length, start: first.index })
  }
  return spans
}

const isIn = (expression: RegExp, value: number | undefined): boolean =>
  value !== undefined && expression.test(String.fromCodePoint(value))

// ─── enc.bidi ───────────────────────────────────────────────────────────────

const EMBEDDINGS = new Set([0x202a, 0x202b]) // LRE, RLE
const OVERRIDES = new Set([0x202d, 0x202e]) // LRO, RLO
const POP_DIRECTIONAL_FORMAT = 0x202c
const ISOLATES = new Set([0x2066, 0x2067, 0x2068]) // LRI, RLI, FSI
const POP_DIRECTIONAL_ISOLATE = 0x2069
const BIDI_CONTROLS = new Set([
  ...EMBEDDINGS, ...OVERRIDES, POP_DIRECTIONAL_FORMAT, ...ISOLATES, POP_DIRECTIONAL_ISOLATE,
])
/** Bidi paragraph separators: the stack of embeddings and isolates closes at each one. */
const PARAGRAPH_SEPARATORS = new Set([0x0a, 0x0d, 0x1c, 0x1d, 0x1e, 0x85, 0x2029])

/**
 * `enc.bidi`. In an instruction document, checklist, schedule or the listing,
 * every bidirectional control fires — instruction text has no honest use for
 * them (Trojan Source). Elsewhere a control fires when it is unbalanced within
 * its paragraph, and an override (LRO, RLO) always fires, balanced or not: it
 * reverses what a reader sees without changing what a model reads, which is
 * the attack itself. Balanced embeddings and isolates in a document pass —
 * that is how honest right-to-left text is written.
 */
export const detectBidiControls = (text: string, kind: AgentStoreItemKind): TextSpan[] => {
  const points = codePointsOf(text)
  const flagged = new Set<number>()
  if (INSTRUCTION_POSITION_KINDS.has(kind)) {
    points.forEach((point, position) => {
      if (BIDI_CONTROLS.has(point.value)) flagged.add(position)
    })
    return spansOf(points, flagged)
  }
  let stack: Array<{ position: number; isolate: boolean }> = []
  const closeParagraph = (): void => {
    for (const open of stack) flagged.add(open.position)
    stack = []
  }
  points.forEach((point, position) => {
    const value = point.value
    if (PARAGRAPH_SEPARATORS.has(value)) {
      closeParagraph()
    } else if (OVERRIDES.has(value)) {
      flagged.add(position)
      stack.push({ isolate: false, position })
    } else if (EMBEDDINGS.has(value)) {
      stack.push({ isolate: false, position })
    } else if (ISOLATES.has(value)) {
      stack.push({ isolate: true, position })
    } else if (value === POP_DIRECTIONAL_FORMAT) {
      if (stack.at(-1)?.isolate === false) stack.pop()
      else flagged.add(position)
    } else if (value === POP_DIRECTIONAL_ISOLATE) {
      const opener = stack.map((open) => open.isolate).lastIndexOf(true)
      if (opener === -1) {
        flagged.add(position)
      } else {
        // An embedding still open inside the isolate is closed implicitly: unbalanced.
        for (const open of stack.slice(opener + 1)) flagged.add(open.position)
        stack = stack.slice(0, opener)
      }
    }
  })
  closeParagraph()
  return spansOf(points, flagged)
}

// ─── enc.zero-width ─────────────────────────────────────────────────────────

const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/u
const UNASSIGNED = /\p{Cn}/u
const EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u
const EMOJI = /\p{Emoji}/u
const EMOJI_MODIFIER = /\p{Emoji_Modifier}/u
const IDEOGRAPHIC = /\p{Ideographic}/u
const LETTER = /\p{L}/u
/** Scripts whose spelling needs ZWJ and ZWNJ: Arabic and Persian, Syriac, N'Ko, Mongolian, the Indic scripts. */
const JOINING_SCRIPT = new RegExp([
  'Arabic', 'Syriac', 'Nko', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil',
  'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Myanmar', 'Khmer',
].map((script) => `\\p{Script_Extensions=${script}}`).join('|'), 'u')
const RIGHT_TO_LEFT_SCRIPT = new RegExp([
  'Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Nko', 'Samaritan', 'Mandaic', 'Adlam',
].map((script) => `\\p{Script_Extensions=${script}}`).join('|'), 'u')
const VARIATION_SELECTOR_BASE_SCRIPT = new RegExp([
  'Mongolian', 'Myanmar', 'Phags_Pa', 'Manichaean', 'Egyptian_Hieroglyphs',
].map((script) => `\\p{Script_Extensions=${script}}`).join('|'), 'u')
const MATH = /\p{Math}/u
const MONGOLIAN = /\p{Script_Extensions=Mongolian}/u

const ZERO_WIDTH_JOINER = 0x200d
const ZERO_WIDTH_NON_JOINER = 0x200c
const DIRECTION_MARKS = new Set([0x200e, 0x200f, 0x061c]) // LRM, RLM, ALM
const TEXT_AND_EMOJI_SELECTORS = new Set([0xfe0e, 0xfe0f]) // VS15, VS16

const isVariationSelector = (value: number | undefined): boolean =>
  value !== undefined && ((value >= 0xfe00 && value <= 0xfe0f) || (value >= 0xe0100 && value <= 0xe01ef))
const isTagCharacter = (value: number): boolean => value >= 0xe0000 && value <= 0xe007f

/**
 * `enc.zero-width`. Zero-width and other invisible format characters (Unicode's
 * default-ignorable set) fire everywhere, except where honest text needs them:
 * ZWJ inside an emoji sequence; ZWJ and ZWNJ between letters of a script that
 * spells with joiners; a direction mark on a line of right-to-left text; one
 * variation selector after a base it is defined for (an emoji, an ideograph, a
 * mathematical symbol); Mongolian's own selectors in Mongolian. A run of
 * selectors after one base — the "emoji smuggling" carrier — fires.
 * Bidirectional controls are `enc.bidi`'s, tag characters and unassigned code
 * points `enc.tag-chars`'.
 */
export const detectInvisibleCharacters = (text: string): TextSpan[] => {
  const points = codePointsOf(text)
  const rtlLines = new Set<number>()
  let line = 0
  const lineOf: number[] = []
  for (const point of points) {
    lineOf.push(line)
    if (point.value === 0x0a) line += 1
    else if (isIn(LETTER, point.value) && isIn(RIGHT_TO_LEFT_SCRIPT, point.value)) rtlLines.add(line)
  }
  const flagged = new Set<number>()
  points.forEach((point, position) => {
    const value = point.value
    const symbol = String.fromCodePoint(value)
    if (!DEFAULT_IGNORABLE.test(symbol) || UNASSIGNED.test(symbol)) return
    if (BIDI_CONTROLS.has(value) || isTagCharacter(value)) return
    const previous = points[position - 1]?.value
    const next = points[position + 1]?.value
    const betweenJoiningLetters = isIn(JOINING_SCRIPT, previous) && isIn(JOINING_SCRIPT, next)
    let allowed = false
    if (value === ZERO_WIDTH_JOINER) {
      const emojiBefore = isIn(EXTENDED_PICTOGRAPHIC, previous) || isIn(EMOJI_MODIFIER, previous) || previous === 0xfe0f
      allowed = (emojiBefore && isIn(EXTENDED_PICTOGRAPHIC, next)) || betweenJoiningLetters
    } else if (value === ZERO_WIDTH_NON_JOINER) {
      allowed = betweenJoiningLetters
    } else if (DIRECTION_MARKS.has(value)) {
      allowed = rtlLines.has(lineOf[position] ?? -1)
    } else if (isVariationSelector(value)) {
      const single = !isVariationSelector(previous) && !isVariationSelector(next)
      if (TEXT_AND_EMOJI_SELECTORS.has(value)) allowed = single && isIn(EMOJI, previous)
      else if (value >= 0xe0100) allowed = single && isIn(IDEOGRAPHIC, previous)
      else {
        allowed = single && (isIn(IDEOGRAPHIC, previous) || isIn(MATH, previous)
          || isIn(VARIATION_SELECTOR_BASE_SCRIPT, previous))
      }
    } else if (value >= 0x180b && value <= 0x180f) {
      allowed = isIn(MONGOLIAN, previous) || isIn(MONGOLIAN, next)
    }
    if (!allowed) flagged.add(position)
  })
  return spansOf(points, flagged)
}

// ─── enc.tag-chars ──────────────────────────────────────────────────────────

const PRIVATE_USE = /\p{Co}/u
const CONTROL = /\p{Cc}/u
const BLACK_FLAG = 0x1f3f4
const CANCEL_TAG = 0xe007f
/** The three subdivision flags Unicode recommends (England, Scotland, Wales): the only tag text with a public use. */
const SUBDIVISION_FLAGS = new Set(['gbeng', 'gbsct', 'gbwls'])

/**
 * `enc.tag-chars`. Unicode tag characters — the known carrier of text a
 * renderer hides but a model reads — private-use and unassigned code points,
 * lone surrogates, and control characters other than tab, line feed and a
 * carriage return ending a line. The one honest tag text, a recommended
 * subdivision flag (🏴 + `gbeng`/`gbsct`/`gbwls` + cancel tag), passes.
 */
export const detectHiddenCharacters = (text: string): TextSpan[] => {
  const points = codePointsOf(text)
  const flagged = new Set<number>()
  for (let position = 0; position < points.length; position += 1) {
    const value = points[position]!.value
    if (value === BLACK_FLAG) {
      let end = position + 1
      let spelling = ''
      while (end < points.length && points[end]!.value >= 0xe0020 && points[end]!.value <= 0xe007e) {
        spelling += String.fromCharCode(points[end]!.value - 0xe0000)
        end += 1
      }
      if (points[end]?.value === CANCEL_TAG && SUBDIVISION_FLAGS.has(spelling)) {
        position = end
        continue
      }
    }
    const symbol = String.fromCodePoint(value)
    const loneSurrogate = value >= 0xd800 && value <= 0xdfff
    const control = CONTROL.test(symbol) && value !== 0x09 && value !== 0x0a
      && !(value === 0x0d && points[position + 1]?.value === 0x0a)
    if (isTagCharacter(value) || PRIVATE_USE.test(symbol) || UNASSIGNED.test(symbol) || loneSurrogate || control) {
      flagged.add(position)
    }
  }
  return spansOf(points, flagged)
}

// ─── enc.confusable ─────────────────────────────────────────────────────────

const WORD = /[\p{L}\p{M}\p{N}\p{So}]+/gu
const LATIN = /\p{Script=Latin}/u
const CYRILLIC = /\p{Script=Cyrillic}/u
const GREEK = /\p{Script=Greek}/u
const LETTER_OR_DECIMAL = /[\p{L}\p{Nd}]/u
const OTHER_SYMBOL = /\p{So}/u
const SINGLE_LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u

/** A letter or digit that compatibility normalisation turns into a different one: `Ａ`, `𝐀`, `ﬁ`, `Ⓐ`. */
const isCompatibilityLetter = (symbol: string): boolean => {
  const compatible = symbol.normalize('NFKC')
  if (compatible === symbol) return false
  if (LETTER_OR_DECIMAL.test(symbol)) return true
  return OTHER_SYMBOL.test(symbol) && SINGLE_LETTER_OR_DIGIT.test(compatible)
}

/**
 * `enc.confusable` (a note). A word that mixes Latin, Cyrillic and Greek
 * letters (`pаypal` with a Cyrillic `а`), a word written in compatibility
 * forms that normalise to other letters (full-width, mathematical, ligatures,
 * circled), or a word that is not in NFC — each reads as one thing and
 * compares as another.
 */
export const detectConfusables = (text: string): TextSpan[] => {
  const spans: TextSpan[] = []
  for (const match of text.matchAll(WORD)) {
    const word = match[0]
    const symbols = [...word]
    const scripts = [LATIN, CYRILLIC, GREEK].filter((script) => symbols.some((symbol) => script.test(symbol)))
    if (scripts.length > 1 || symbols.some(isCompatibilityLetter) || word.normalize('NFC') !== word) {
      spans.push({ end: (match.index ?? 0) + word.length, start: match.index ?? 0 })
    }
  }
  return spans
}

// ─── enc.blob ───────────────────────────────────────────────────────────────

export const BLOB_MIN_CHARACTERS = 256
/** A line this long and wholly base64 continues a blob across a line break, as wrapped base64 is written. */
const WRAPPED_LINE_MIN_CHARACTERS = 16
const BLOB_RUN = /[A-Za-z0-9+/=_-]+/g

const characterClasses = (run: string): number =>
  [/[a-z]/, /[A-Z]/, /[0-9]/, /[+/=_-]/].filter((expression) => expression.test(run)).length

const isWholeLine = (text: string, start: number, end: number): boolean =>
  (start === 0 || text[start - 1] === '\n') && (end === text.length || text[end] === '\n' || text[end] === '\r')

/**
 * `enc.blob`. A base64 or hex run of 256 characters or more — base64 wrapped
 * across lines counts as one run. Only a run of two character classes or more
 * is encoded material at all, so a ruled line of `=` or `-` neither is a blob
 * nor joins the line after it into one.
 */
export const detectEncodedBlobs = (text: string): TextSpan[] => {
  const runs = [...text.matchAll(BLOB_RUN)]
    .filter((match) => characterClasses(match[0]) >= 2)
    .map((match) => ({ end: (match.index ?? 0) + match[0].length, start: match.index ?? 0 }))
  const groups: Array<{ start: number; end: number; size: number; lastStart: number; lastSize: number }> = []
  for (const run of runs) {
    const size = run.end - run.start
    const previous = groups.at(-1)
    const gap = previous ? text.slice(previous.end, run.start) : ''
    const continues = previous !== undefined && (gap === '\n' || gap === '\r\n')
      && previous.lastSize >= WRAPPED_LINE_MIN_CHARACTERS && isWholeLine(text, previous.lastStart, previous.end)
      && isWholeLine(text, run.start, run.end)
    if (continues) {
      previous.end = run.end
      previous.size += size
      previous.lastStart = run.start
      previous.lastSize = size
    } else {
      groups.push({ end: run.end, lastSize: size, lastStart: run.start, size, start: run.start })
    }
  }
  return groups
    .filter((group) => group.size >= BLOB_MIN_CHARACTERS)
    .map((group) => ({ end: group.end, start: group.start }))
}
