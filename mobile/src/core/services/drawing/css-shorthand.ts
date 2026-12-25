import { readColor } from './css-colors'
import { splitWords } from './css-values'

/** A shorthand taken apart, so that the cascade only ever compares single properties. */

type Pairs = [string, string][]

export const SIDES = ['top', 'right', 'bottom', 'left'] as const

const four = (words: string[]): [string, string, string, string] => {
  const [top = '0', right = top, bottom = top, left = right] = words
  return [top, right, bottom, left]
}

const LINES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'])

const isColor = (word: string): boolean => readColor(word, '#000000') !== undefined

/** `1px solid red`, in any order. */
const line = (value: string): { width: string; style: string; color: string } => {
  const found = { width: 'medium', style: 'none', color: 'currentcolor' }
  for (const word of splitWords(value, ' ')) {
    if (LINES.has(word.toLowerCase())) found.style = word.toLowerCase()
    else if (isColor(word)) found.color = word
    else found.width = word
  }
  return found
}

const edge = (sides: readonly string[], value: string): Pairs => {
  const { width, style, color } = line(value)
  return sides.flatMap((side): Pairs => [
    [`border-${side}-width`, width], [`border-${side}-style`, style], [`border-${side}-color`, color],
  ])
}

const SIZE = String.raw`[\d.]+(?:px|r?em|%|pt|vw|vh|ch)|(?:xx?-)?(?:small|large)|medium|smaller|larger`
const FONT_SIZES = new RegExp(String.raw`^(?:${SIZE}|(?:calc|clamp|min|max)\(.*\))(?:\/(.+))?$`, 'i')

const font = (value: string): Pairs => {
  const words = splitWords(value, ' ')
  const at = words.findIndex(word => FONT_SIZES.test(word))
  if (at < 0) return []
  const [size = '', height] = splitWords(words[at]!, '/')
  const before = words.slice(0, at)
  return [
    ['font-size', size], ['line-height', height ?? 'normal'], ['font-family', words.slice(at + 1).join(' ')],
    ['font-style', before.find(word => /^(?:italic|oblique)$/i.test(word)) ?? 'normal'],
    ['font-weight', before.find(word => /^(?:bold|bolder|lighter|\d+)$/i.test(word)) ?? '400'],
  ]
}

const flex = (value: string): Pairs => {
  const words = splitWords(value, ' ')
  if (value === 'none') return [['flex-grow', '0'], ['flex-shrink', '0'], ['flex-basis', 'auto']]
  if (value === 'auto') return [['flex-grow', '1'], ['flex-shrink', '1'], ['flex-basis', 'auto']]
  const numbers = words.filter(word => /^[\d.]+$/.test(word))
  const basis = words.find(word => !/^[\d.]+$/.test(word)) ?? (numbers.length > 2 ? numbers[2]! : '0%')
  return [['flex-grow', numbers[0] ?? '1'], ['flex-shrink', numbers[1] ?? '1'], ['flex-basis', basis]]
}

const background = (value: string): Pairs => {
  const layers = splitWords(value, ',')
  const images: string[] = []
  let color = 'transparent'
  let size = 'auto'
  let clip = 'border-box'
  layers.forEach(layer => {
    const [front = '', back = ''] = splitWords(layer.replace(/\s*\/\s*/g, ' / '), '/')
    if (back) size = splitWords(back, ' ').filter(word => /^(?:cover|contain|auto|[\d.]+\S*)$/.test(word)).join(' ')
    for (const word of [...splitWords(front, ' '), ...splitWords(back, ' ')]) {
      if (/^(?:-webkit-)?(?:[a-z-]*gradient|url|image-set)\(/i.test(word)) images.push(word)
      else if (word === 'text') clip = 'text'
      else if (isColor(word)) color = word
    }
  })
  return [['background-color', color], ['background-image', images.join(', ') || 'none'], ['background-size', size],
    ['background-clip', clip]]
}

const line2 = (value: string): [string, string] => {
  const [start = 'auto', end = 'auto'] = splitWords(value.replace(/\//g, ' / '), '/')
  return [start, end]
}

const two = (value: string): [string, string] => {
  const [first = value, second = first] = splitWords(value, ' ')
  return [first, second]
}

const pair = (value: string, first: string, second: string): Pairs => {
  const [one, other] = two(value)
  return [[first, one], [second, other]]
}

const radius = (value: string): Pairs => {
  const [top, right, bottom, left] = four(splitWords(splitWords(value, '/')[0] ?? '0', ' '))
  return [['border-top-left-radius', top], ['border-top-right-radius', right], ['border-bottom-right-radius', bottom],
    ['border-bottom-left-radius', left]]
}

const area = (value: string): Pairs => {
  const words = splitWords(value.replace(/\//g, ' / '), '/')
  if (words.length === 1 && !/^(?:auto|span|-?\d)/.test(words[0]!)) return [['grid-area', words[0]!]]
  return [['grid-row-start', words[0] ?? 'auto'], ['grid-column-start', words[1] ?? 'auto'],
    ['grid-row-end', words[2] ?? 'auto'], ['grid-column-end', words[3] ?? 'auto']]
}

const sidesOf = (value: string, name: (side: string) => string): Pairs => {
  const values = four(splitWords(value, ' '))
  return SIDES.map((side, index) => [name(side), values[index]!])
}

/** Start and end as left and right: a page that runs the other way is mirrored where it is laid out. */
const LOGICAL: Record<string, string> = {
  'inline-size': 'width', 'block-size': 'height', 'min-inline-size': 'min-width', 'max-inline-size': 'max-width',
  'min-block-size': 'min-height', 'max-block-size': 'max-height', 'margin-inline-start': 'margin-left',
  'margin-inline-end': 'margin-right', 'margin-block-start': 'margin-top', 'margin-block-end': 'margin-bottom',
  'padding-inline-start': 'padding-left', 'padding-inline-end': 'padding-right', 'padding-block-start': 'padding-top',
  'padding-block-end': 'padding-bottom', 'inset-inline-start': 'left', 'inset-inline-end': 'right',
  'inset-block-start': 'top', 'inset-block-end': 'bottom', 'grid-row-gap': 'row-gap', 'grid-column-gap': 'column-gap',
  'word-wrap': 'overflow-wrap', '-webkit-box-shadow': 'box-shadow', '-webkit-background-clip': 'background-clip',
  '-webkit-text-fill-color': 'text-fill-color', 'border-start-start-radius': 'border-top-left-radius',
  'border-start-end-radius': 'border-top-right-radius', 'border-end-start-radius': 'border-bottom-left-radius',
  'border-end-end-radius': 'border-bottom-right-radius', 'text-decoration': 'text-decoration-line',
}

const WIDE = /^(?:inherit|initial|unset|revert|revert-layer)$/i

/** What a word that holds for everything means for a shorthand. */
const PARTS: Record<string, string[]> = {
  margin: SIDES.map(side => `margin-${side}`), padding: SIDES.map(side => `padding-${side}`), inset: [...SIDES],
  border: SIDES.flatMap(side => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`]),
  background: ['background-color', 'background-image'], gap: ['row-gap', 'column-gap'],
  flex: ['flex-grow', 'flex-shrink', 'flex-basis'], overflow: ['overflow-x', 'overflow-y'],
  font: ['font-size', 'line-height', 'font-family', 'font-style', 'font-weight'],
  'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius',
    'border-bottom-left-radius'],
  'list-style': ['list-style-type'], outline: ['outline-width', 'outline-style', 'outline-color'],
}

const expandOne = (name: string, value: string): Pairs => {
  switch (name) {
    case 'margin': case 'padding': return sidesOf(value, side => `${name}-${side}`)
    case 'inset': return sidesOf(value, side => side)
    case 'margin-inline': case 'padding-inline': {
      const kind = name.slice(0, -7)
      return pair(value, `${kind}-left`, `${kind}-right`)
    }
    case 'margin-block': case 'padding-block': {
      const kind = name.slice(0, -6)
      return pair(value, `${kind}-top`, `${kind}-bottom`)
    }
    case 'inset-inline': return pair(value, 'left', 'right')
    case 'inset-block': return pair(value, 'top', 'bottom')
    case 'border': return edge(SIDES, value)
    case 'border-inline': return edge(['left', 'right'], value)
    case 'border-block': return edge(['top', 'bottom'], value)
    case 'border-inline-start': return edge(['left'], value)
    case 'border-inline-end': return edge(['right'], value)
    case 'border-block-start': return edge(['top'], value)
    case 'border-block-end': return edge(['bottom'], value)
    case 'border-top': case 'border-right': case 'border-bottom': case 'border-left':
      return edge([name.slice(7)], value)
    case 'border-width': case 'border-style': case 'border-color':
      return sidesOf(value, side => `border-${side}-${name.slice(7)}`)
    case 'border-radius': return radius(value)
    case 'outline': {
      const { width, style, color } = line(value)
      return [['outline-width', width], ['outline-style', style], ['outline-color', color]]
    }
    case 'background': return background(value)
    case 'font': return font(value)
    case 'flex': return flex(value)
    case 'flex-flow': {
      const words = splitWords(value, ' ')
      return [['flex-direction', words.find(word => /^(?:row|column)/.test(word)) ?? 'row'],
        ['flex-wrap', words.find(word => word.includes('wrap')) ?? 'nowrap']]
    }
    case 'gap': case 'grid-gap': return pair(value, 'row-gap', 'column-gap')
    case 'overflow': return pair(value, 'overflow-x', 'overflow-y')
    case 'place-items': return pair(value, 'align-items', 'justify-items')
    case 'place-content': return pair(value, 'align-content', 'justify-content')
    case 'place-self': return pair(value, 'align-self', 'justify-self')
    case 'grid-column': return [['grid-column-start', line2(value)[0]], ['grid-column-end', line2(value)[1]]]
    case 'grid-row': return [['grid-row-start', line2(value)[0]], ['grid-row-end', line2(value)[1]]]
    case 'grid-area': return area(value)
    case 'grid-template': case 'grid': {
      const [rows = 'none', columns = 'none'] = splitWords(value.replace(/\//g, ' / '), '/')
      return [['grid-template-rows', rows], ['grid-template-columns', columns]]
    }
    case 'list-style': {
      const words = splitWords(value, ' ')
      const type = words.find(word => !/^(?:inside|outside)$/.test(word) && !word.startsWith('url('))
      return [['list-style-type', type ?? 'disc']]
    }
    case 'text-decoration-line':
      return [[name, splitWords(value, ' ').filter(word => /^(?:underline|line-through|overline|none)$/.test(word))
        .join(' ') || 'none']]
    default: return [[name, value]]
  }
}

const known = new Map<string, Pairs>()

/** Every property a declaration sets, in the names the rest of the drawing uses. */
export const expand = (written: string, value: string): Pairs => {
  const key = `${written}:${value}`
  const found = known.get(key)
  if (found) return found
  const name = LOGICAL[written] ?? written
  const pairs: Pairs = WIDE.test(value) ? (PARTS[name] ?? [name]).map(part => [part, value.toLowerCase()])
    : expandOne(name, value)
  if (known.size > 5_000) known.clear()
  known.set(key, pairs)
  return pairs
}
