import { contrastRatio, hexToOklch, normaliseHex, solve } from '@nessie/schemas'

/**
 * The colours of a page the Web Designer writes. It names them the same way on
 * every page: words in `--ink` and `--soft` on `--bg`, and `--on-accent` on
 * `--accent`, set for the page in `:root` and again wherever a part of it is
 * another colour. So whether the words can be read is known from the text alone.
 */
export type ColourValues = ReadonlyMap<string, string>

/** Words have to stand out from what is behind them by this much (WCAG 2, level AA). */
const READABLE = 4.5
/** Below this the two colours do not belong together, and a slightly deeper background would not help. */
const CLOSE = 3
const PAIRS = [['--ink', '--bg'], ['--soft', '--bg'], ['--on-accent', '--accent']] as const

export const declaredValues = (css: string): Map<string, string> => new Map(
  [...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map(([, name, value]) => [name!, value!.trim()]))

/** What a name comes to where these values hold. Null for a colour written in a way that is not read here. */
const resolved = (values: ColourValues, name: string, seen: readonly string[] = []): string | null => {
  const value = values.get(name)
  const other = value && /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)?.[1]
  if (!other) return value ?? null
  return seen.includes(other) ? null : resolved(values, other, [...seen, name])
}

/** `colour`, moved further from `other` until the two can be told apart. Null when it cannot get there. */
const movedAway = (colour: string, other: string): string | null => {
  const { C, h, L } = hexToOklch(colour)
  const lighter = contrastRatio(colour, '#ffffff') < contrastRatio(other, '#ffffff')
  const moved = solve(L, lighter ? 1 : -1, [other], READABLE + 0.1, C, h)
  return contrastRatio(moved, other) >= READABLE ? moved : null
}

/**
 * The smallest change that makes the words readable: first the words, by a
 * shade. Words that are white already take a slightly deeper background. Only
 * when neither will do do they turn dark on light, or light on dark.
 */
const mendPair = (text: string, behind: string): { behind?: string; text?: string } => {
  const words = movedAway(text, behind)
  if (words) return { text: words }
  const deeper = contrastRatio(text, behind) >= CLOSE ? movedAway(behind, text) : null
  if (deeper) return { behind: deeper }
  return { text: contrastRatio('#ffffff', behind) >= READABLE ? '#ffffff' : '#111111' }
}

type Unreadable = { behind: string; behindName: string; text: string; textName: string }

/** The pairs these values set that cannot be read, in a page whose own values are `root`. */
const unreadable = (own: ColourValues, root: ColourValues): Unreadable[] => {
  const values = new Map([...root, ...own])
  return PAIRS.flatMap(([textName, behindName]) => {
    if (!own.has(textName) && !own.has(behindName)) return []
    const [text, behind] = [textName, behindName].map((name) => normaliseHex(resolved(values, name) ?? ''))
    return text && behind && contrastRatio(text, behind) < READABLE ? [{ behind, behindName, text, textName }] : []
  })
}

/** What cannot be read where a section, or the page, sets its colours, and what would do instead. */
export const colourFaults = (where: string, own: ColourValues, root: ColourValues): string[] => [
  ...[...own].filter(([, value]) => value.startsWith('#') && !normaliseHex(value))
    .map(([name, value]) => `${where}: ${name} ${value} is not a colour. Write it as # and six figures.`),
  ...unreadable(own, root).map(({ behind, behindName, text, textName }) => {
    const mend = mendPair(text, behind)
    const advice = mend.text ? `${textName}:${mend.text}` : `${behindName}:${mend.behind}`
    return `${where}: ${textName} ${text} on ${behindName} ${behind} is ${contrastRatio(text, behind).toFixed(1)}:1 and `
      + `hard to read. Unless the person chose it, write ${advice} there.`
  }),
]

const set = (css: string, name: string, value: string): string => {
  const written = new RegExp(`(${name}\\s*:\\s*)[^;}]+`)
  return written.test(css) ? css.replace(written, `$1${value}`) : `${css.trimEnd().replace(/;$/, '')};${name}:${value}`
}

/**
 * A new page with its colours moved to where they can be read, and what was
 * moved. The designer picks colours by feel, and is often a shade out: that is
 * put right as the page is saved, without a second turn for it.
 */
export const mendPageColours = (html: string): { html: string; mended: string[] } => {
  const mended: string[] = []
  let root: ColourValues = new Map()
  const palettes = /([^{}<>]+)\{([^{}]*--(?:bg|ink|soft|accent|on-accent)\s*:[^{}]*)\}/g
  const text = html.replace(palettes, (rule, name: string, body: string) => {
    const where = name.trim()
    let css = body
    // A background that moved is judged again with the words that stand on it.
    for (let round = 0; round < PAIRS.length; round += 1) {
      const pair = unreadable(declaredValues(css), root)[0]
      if (!pair) break
      const mend = mendPair(pair.text, pair.behind)
      const [changed, value] = mend.text ? [pair.textName, mend.text] : [pair.behindName, mend.behind!]
      css = set(css, changed, value)
      mended.push(`${where} ${changed}:${value}`)
    }
    if (where === ':root') root = declaredValues(css)
    return css === body ? rule : `${name}{${css}}`
  })
  return { html: text, mended }
}
