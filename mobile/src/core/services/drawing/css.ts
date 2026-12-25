import type { HtmlElement } from './html'

/**
 * One step of a selector: what the element itself must be, and how it stands to the step before it. `name` is a class
 * or id it must have, to find it by.
 */
type Step = { joint: ' ' | '>' | '+' | '~' | ''; tag: string; tests: Test[]; name?: string }
type Test = (element: HtmlElement) => boolean

export type Selector = { steps: Step[]; weight: number; pseudo: string }

export type Declaration = { name: string; value: string; important: boolean }

/** `layered` rules stand in an `@layer`: any rule outside one wins over them, however simple its selector. */
export type Rule = { selector: Selector; declarations: Declaration[]; order: number; layered?: boolean }

/** The window a page is drawn for. */
export type CssWindow = { width: number; height: number }

const siblings = (element: HtmlElement): HtmlElement[] => element.parent?.elements ?? [element]

/** `2n+1`, `odd`, `3`. */
const nth = (words: string): ((place: number) => boolean) => {
  const text = words.trim().toLowerCase().replace(/\s+/g, '')
  if (text === 'odd') return place => place % 2 === 1
  if (text === 'even') return place => place % 2 === 0
  const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(text)
  if (!match) return place => place === Number(text)
  const step = match[1] === '' || match[1] === '+' ? 1 : match[1] === '-' ? -1 : Number(match[1])
  const start = Number(match[2] ?? 0)
  return place => step === 0 ? place === start : (place - start) % step === 0 && (place - start) / step >= 0
}

const placed = (words: string | undefined, of: (element: HtmlElement) => HtmlElement[], back: boolean): Test => {
  const fits = nth(words ?? '1')
  return element => {
    const all = of(element)
    const place = all.indexOf(element)
    return fits(back ? all.length - place : place + 1)
  }
}

const alike = (element: HtmlElement) => siblings(element).filter(item => item.tag === element.tag)

/** The states a page that nobody touches is not in. */
const NEVER = new Set(['hover', 'focus', 'active', 'visited', 'focus-visible', 'focus-within', 'invalid', 'user-invalid',
  'autofill', 'fullscreen', 'modal', 'popover-open'])

const states: Record<string, Test> = {
  root: element => element.parent === null,
  target: element => element.isTarget,
  empty: element => element.children.every(child => child.kind === 'text' && child.text === ''),
  'only-child': element => siblings(element).length === 1,
  'only-of-type': element => alike(element).length === 1,
  link: element => element.tag === 'a' && element.has('href'),
  'any-link': element => element.tag === 'a' && element.has('href'),
  checked: element => element.has('checked') || element.has('selected'),
  disabled: element => element.has('disabled'),
  enabled: element => /^(?:input|button|select|textarea)$/.test(element.tag) && !element.has('disabled'),
  required: element => element.has('required'),
  'placeholder-shown': element => element.has('placeholder')
    && !(element.tag === 'textarea' ? element.text : element.get('value')),
}

const named = (name: string, words: string | undefined): { test: Test; weight: number } => {
  if (NEVER.has(name)) return { test: () => false, weight: 100 }
  const state = states[name]
  if (state) return { test: state, weight: 100 }
  if (name === 'first-child') return { test: placed('1', siblings, false), weight: 100 }
  if (name === 'last-child') return { test: placed('1', siblings, true), weight: 100 }
  if (name === 'first-of-type') return { test: placed('1', alike, false), weight: 100 }
  if (name === 'last-of-type') return { test: placed('1', alike, true), weight: 100 }
  if (name === 'nth-child') return { test: placed(words, siblings, false), weight: 100 }
  if (name === 'nth-last-child') return { test: placed(words, siblings, true), weight: 100 }
  if (name === 'nth-of-type') return { test: placed(words, alike, false), weight: 100 }
  if (name === 'nth-last-of-type') return { test: placed(words, alike, true), weight: 100 }
  if (name === 'not' || name === 'is' || name === 'where' || name === 'matches') {
    const inner = readSelectors(words ?? '')
    const any: Test = element => inner.some(selector => matches(element, selector))
    const weight = name === 'where' ? 0 : Math.max(0, ...inner.map(selector => selector.weight))
    return { test: name === 'not' ? element => !any(element) : any, weight }
  }
  if (name === 'has') {
    const inner = splitSelectors(words ?? '').map(item => {
      const joint = /^[>+~]/.exec(item)?.[0] ?? ''
      return { joint, selector: readSelector(joint ? item.slice(1) : item) }
    })
    const holds: Test = element => inner.some(({ joint, selector }) => {
      if (!selector) return false
      const all = siblings(element)
      const after = all.slice(all.indexOf(element) + 1)
      if (joint === '>') return element.elements.some(item => matches(item, selector))
      if (joint === '+') return after.slice(0, 1).some(item => matches(item, selector))
      if (joint === '~') return after.some(item => matches(item, selector))
      return element.elements.some(item => item.first(one => matches(one, selector)) !== undefined)
    })
    return { test: holds, weight: Math.max(0, ...inner.map(item => item.selector?.weight ?? 0)) }
  }
  return { test: () => false, weight: 100 }
}

const attribute = (words: string): Test => {
  const match = /^\s*([^\s~|^$*=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]*))\s*([is])?)?\s*$/i.exec(words)
  if (!match) return () => false
  const name = match[1]!.toLowerCase()
  if (!match[2]) return element => element.has(name)
  const small = match[6]?.toLowerCase() === 'i'
  const wanted = (match[3] ?? match[4] ?? match[5] ?? '')
  const value = small ? wanted.toLowerCase() : wanted
  return element => {
    const found = element.get(name)
    if (found === undefined) return false
    const text = small ? found.toLowerCase() : found
    switch (match[2]) {
      case '=': return text === value
      case '~=': return text.split(/\s+/).includes(value)
      case '|=': return text === value || text.startsWith(`${value}-`)
      case '^=': return value !== '' && text.startsWith(value)
      case '$=': return value !== '' && text.endsWith(value)
      default: return value !== '' && text.includes(value)
    }
  }
}

/** Splits at commas outside brackets. */
const splitSelectors = (text: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let word = ''
  for (const letter of text) {
    if (letter === '(' || letter === '[') depth += 1
    if (letter === ')' || letter === ']') depth -= 1
    if (letter === ',' && depth === 0) {
      parts.push(word.trim())
      word = ''
    } else word += letter
  }
  parts.push(word.trim())
  return parts.filter(Boolean)
}

const NAME = /^(?:\\.|[\w-]|[^\x00-\x7f])+/
const PSEUDO_ELEMENTS = new Set(['before', 'after', 'placeholder', 'first-line', 'first-letter', 'marker', 'selection',
  'backdrop'])

export const readSelector = (text: string): Selector | null => {
  const steps: Step[] = []
  let step: Step = { joint: '', tag: '', tests: [] }
  let weight = 0
  let pseudo = ''
  let used = false
  let rest = text.trim()
  const name = (): string | null => {
    const found = NAME.exec(rest)
    if (!found) return null
    rest = rest.slice(found[0].length)
    return found[0].replace(/\\(.)/g, '$1')
  }
  while (rest) {
    const joint = /^\s*([>+~])\s*|^\s+/.exec(rest)
    if (joint) {
      if (!used) return null
      steps.push(step)
      step = { joint: (joint[1] ?? ' ') as Step['joint'], tag: '', tests: [] }
      used = false
      rest = rest.slice(joint[0].length)
      continue
    }
    const first = rest[0]!
    used = true
    if (first === '*') rest = rest.slice(1)
    else if (first === '.' || first === '#') {
      rest = rest.slice(1)
      const word = name()
      if (!word) return null
      if (first === '.') step.tests.push(element => element.hasClass(word))
      else step.tests.push(element => element.get('id') === word)
      step.name ??= first + word
      weight += first === '.' ? 100 : 10_000
    } else if (first === '[') {
      const end = rest.indexOf(']')
      if (end < 0) return null
      step.tests.push(attribute(rest.slice(1, end)))
      weight += 100
      rest = rest.slice(end + 1)
    } else if (first === ':') {
      const double = rest.startsWith('::')
      rest = rest.slice(double ? 2 : 1)
      const word = name()?.toLowerCase()
      if (!word) return null
      let inside: string | undefined
      if (rest.startsWith('(')) {
        let depth = 0
        let end = 0
        for (; end < rest.length; end += 1) {
          if (rest[end] === '(') depth += 1
          if (rest[end] === ')' && --depth === 0) break
        }
        inside = rest.slice(1, end)
        rest = rest.slice(end + 1)
      }
      if (double || PSEUDO_ELEMENTS.has(word)) {
        pseudo = word
        weight += 1
      } else {
        const state = named(word, inside)
        step.tests.push(state.test)
        weight += state.weight
      }
    } else {
      const word = name()
      if (!word) return null
      step.tag = word.toLowerCase()
      weight += 1
    }
  }
  if (!used) return null
  return { steps: [...steps, step], weight, pseudo }
}

export const readSelectors = (text: string): Selector[] =>
  splitSelectors(text).map(readSelector).filter((item): item is Selector => item !== null)

const fits = (element: HtmlElement, step: Step): boolean =>
  (step.tag === '' || step.tag === element.tag.toLowerCase()) && step.tests.every(test => test(element))

/** Whether the selector names the element, whatever part of it (`::before`) the selector is about. */
export const matches = (element: HtmlElement, selector: Selector): boolean => {
  const from = (at: HtmlElement, index: number): boolean => {
    const step = selector.steps[index]!
    if (!fits(at, step)) return false
    if (index === 0) return true
    if (step.joint === '>') return at.parent !== null && from(at.parent, index - 1)
    if (step.joint === ' ') {
      for (let above = at.parent; above; above = above.parent) if (from(above, index - 1)) return true
      return false
    }
    const before = siblings(at).slice(0, siblings(at).indexOf(at))
    if (step.joint === '+') return before.length > 0 && from(before[before.length - 1]!, index - 1)
    return before.some(item => from(item, index - 1))
  }
  return from(element, selector.steps.length - 1)
}

/** `color: red; margin: 0 !important`. */
export const readDeclarations = (text: string): Declaration[] => {
  const found: Declaration[] = []
  let depth = 0
  let quote = ''
  let word = ''
  const finish = (): void => {
    const middle = word.indexOf(':')
    if (middle > 0) {
      const name = word.slice(0, middle).trim()
      const value = word.slice(middle + 1).trim()
      const important = /!\s*important$/i.test(value)
      found.push({
        name: name.startsWith('--') ? name : name.toLowerCase(),
        value: important ? value.replace(/\s*!\s*important$/i, '') : value, important,
      })
    }
    word = ''
  }
  for (const letter of text) {
    if (quote) {
      if (letter === quote) quote = ''
    } else if (letter === '"' || letter === "'") quote = letter
    else if (letter === '(') depth += 1
    else if (letter === ')') depth -= 1
    else if (letter === ';' && depth <= 0) {
      finish()
      continue
    }
    word += letter
  }
  finish()
  return found
}

/** `width >= 640px` or `20em < width <= 40em`. */
const RANGE =
  /^(?:([\d.]+)(px|em|rem)\s*(<=?)\s*)?(width|height)\s*(?:(<=?|>=?)\s*([\d.]+)(px|em|rem))?$/

/** Whether a page in this window is what the words of an `@media` rule ask for. */
export const mediaFits = (words: string, window: CssWindow): boolean => words.split(',').some(part => {
  const text = part.trim().toLowerCase()
  if (!text) return true
  const turned = /^not\s/.test(text)
  const fits = text.replace(/^(?:not|only)\s+/, '').split(/\s+and\s+/).every(item => {
    const word = item.trim()
    if (word === 'screen' || word === 'all') return true
    if (!word.startsWith('(')) return false
    const inside = word.slice(1, -1)
    const range = RANGE.exec(inside)
    if (range) {
      const size = window[range[4] as 'width' | 'height']
      const low = range[1] ? Number(range[1]) * (range[2] === 'px' ? 1 : 16) : null
      const bound = range[6] ? Number(range[6]) * (range[7] === 'px' ? 1 : 16) : null
      return (low === null || low <= size) && (bound === null || (range[5]!.startsWith('<') ? size <= bound : size >= bound))
    }
    const [name, value = ''] = inside.split(':').map(piece => piece.trim())
    const size = parseFloat(value) * (/r?em$/.test(value) ? 16 : 1)
    switch (name) {
      case 'min-width': return window.width >= size
      case 'max-width': return window.width <= size
      case 'min-height': return window.height >= size
      case 'max-height': return window.height <= size
      case 'orientation': return value === (window.width > window.height ? 'landscape' : 'portrait')
      case 'prefers-color-scheme': return value === 'light'
      case 'prefers-reduced-motion': return value === 'reduce' || value === ''
      case 'color': return true
      default: return false
    }
  })
  return fits !== turned
})

/** The rules of a stylesheet that hold in this window, in the order they are written. */
export const readStylesheet = (source: string, window: CssWindow, order = 0): Rule[] => {
  const rules: Rule[] = []
  const text = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(/<!--|-->/g, ' ')
  const read = (part: string, layered: boolean): void => {
    let at = 0
    while (at < part.length) {
      const open = part.indexOf('{', at)
      const end = part.indexOf(';', at)
      if (open < 0) return
      // `@import` and `@charset` have no braces.
      if (end >= 0 && end < open && part.slice(at, end).trim().startsWith('@')) {
        at = end + 1
        continue
      }
      let depth = 0
      let close = open
      for (; close < part.length; close += 1) {
        if (part[close] === '{') depth += 1
        if (part[close] === '}' && --depth === 0) break
      }
      const head = part.slice(at, open).trim().replace(/^[;}\s]+/, '')
      const inside = part.slice(open + 1, close)
      at = close + 1
      if (!head.startsWith('@')) {
        const declarations = readDeclarations(inside)
        if (declarations.length === 0) continue
        for (const selector of readSelectors(head)) {
          rules.push({ selector, declarations, order: order + rules.length, ...(layered ? { layered } : {}) })
        }
        continue
      }
      const name = /^@([\w-]+)/.exec(head)?.[1]?.toLowerCase()
      const words = head.slice((name ?? '').length + 1).trim()
      if (name === 'layer') read(inside, true)
      else if (name === 'supports' || (name === 'media' && mediaFits(words, window))) read(inside, layered)
    }
  }
  read(text, false)
  return rules
}
