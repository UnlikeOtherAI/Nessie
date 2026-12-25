type Part = { segment: string; index: number; input: string }

const joiner = '\u200d'
/** Belongs to the character before it: accents and vowel signs, skin tones, keycaps, flag tags, the joiner itself. */
const follows = /^[\p{M}\p{Emoji_Modifier}\u200c\u200d\u{e0020}-\u{e007f}]$/u
const pictograph = /^\p{Extended_Pictographic}$/u
const region = /^\p{Regional_Indicator}$/u
const hangulStart = /^[\u1100-\u115f\ua960-\ua97c]$/u
const hangulInner = /^[\u1160-\u11ff\ud7b0-\ud7fb]$/u

const graphemes = function* (input: string): Generator<Part> {
  let segment = ''
  let index = 0
  let last = ''
  // An odd number of region letters waits for the one that completes the flag.
  let halfFlag = false
  let picture = false
  for (const point of input) {
    const joins: boolean = segment !== '' && (
      follows.test(point)
      || (last === joiner && picture && pictograph.test(point))
      || (halfFlag && region.test(point))
      || (last === '\r' && point === '\n')
      || (hangulInner.test(point) && (hangulStart.test(last) || hangulInner.test(last)))
    )
    if (segment !== '' && !joins) {
      yield { segment, index, input }
      index += segment.length
      segment = ''
    }
    if (!joins) picture = pictograph.test(point)
    halfFlag = region.test(point) && !(joins && halfFlag)
    segment += point
    last = point
  }
  if (segment !== '') yield { segment, index, input }
}

/** Splits text into the characters a person sees. The app asks for nothing else, so nothing else is here. */
export class HostSegmenter {
  constructor(_locales?: string | readonly string[], options: Intl.SegmenterOptions = {}) {
    const granularity = options.granularity ?? 'grapheme'
    if (granularity !== 'grapheme') throw new RangeError(`Intl.Segmenter has no ${granularity} segments in this app`)
  }

  segment(input: string): Iterable<Part> {
    return { [Symbol.iterator]: () => graphemes(input) }
  }
}

/**
 * Hermes has no `Intl.Segmenter`, and `@nessie/executor-protocol` makes one while it loads. So the app's entry
 * imports this file first.
 */
if (!('Segmenter' in Intl)) {
  Object.defineProperty(Intl, 'Segmenter', { configurable: true, writable: true, value: HostSegmenter })
}
