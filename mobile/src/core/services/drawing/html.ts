import { decodeEntities } from './html-entities'

/** A document as a tree of elements and words. There is no browser here: nothing runs and nothing is fetched. */

export type HtmlText = { kind: 'text'; text: string; parent: HtmlElement | null }

export type HtmlNode = HtmlElement | HtmlText

export class HtmlElement {
  readonly kind = 'element'
  readonly attributes = new Map<string, string>()
  children: HtmlNode[] = []
  parent: HtmlElement | null = null
  /** The place on the page that its address leads to. */
  isTarget = false
  private names: { of: string; list: string[] } | null = null

  /** `key` names the element for as long as the document lives. */
  constructor(readonly tag: string, readonly key: number) {}

  get(name: string): string | undefined { return this.attributes.get(name) }
  has(name: string): boolean { return this.attributes.has(name) }

  get classes(): string[] {
    const of = this.attributes.get('class') ?? ''
    if (this.names?.of !== of) this.names = { of, list: of.split(/\s+/).filter(Boolean) }
    return this.names.list
  }

  hasClass(name: string): boolean { return this.classes.includes(name) }

  setClass(name: string, on: boolean): void {
    if (on === this.hasClass(name)) return
    this.attributes.set('class', (on ? [...this.classes, name] : this.classes.filter(item => item !== name)).join(' '))
  }

  /** Sets or takes away one value of the element's own style. */
  setStyle(name: string, value: string | null): void {
    const kept = (this.attributes.get('style') ?? '').split(/;(?![^(]*\))/)
      .filter(part => part.trim() && part.slice(0, part.indexOf(':')).trim().toLowerCase() !== name)
    if (value) kept.push(`${name}:${value}`)
    this.attributes.set('style', kept.join(';'))
  }

  get elements(): HtmlElement[] {
    return this.children.filter((child): child is HtmlElement => child.kind === 'element')
  }

  get text(): string {
    return this.children.map(child => child.kind === 'text' ? child.text : child.text).join('')
  }

  setText(text: string): void { this.children = [{ kind: 'text', text, parent: this }] }

  append(child: HtmlNode): void {
    child.parent = this
    this.children.push(child)
  }

  /** The element and everything in it, in the order of the document. */
  walk(visit: (element: HtmlElement) => void): void {
    visit(this)
    for (const child of this.children) if (child.kind === 'element') child.walk(visit)
  }

  all(test: (element: HtmlElement) => boolean): HtmlElement[] {
    const found: HtmlElement[] = []
    this.walk(element => { if (test(element)) found.push(element) })
    return found
  }

  first(test: (element: HtmlElement) => boolean): HtmlElement | undefined {
    if (test(this)) return this
    for (const child of this.children) {
      const found = child.kind === 'element' ? child.first(test) : undefined
      if (found) return found
    }
    return undefined
  }

  closest(test: (element: HtmlElement) => boolean): HtmlElement | null {
    let element: HtmlElement | null = this as HtmlElement
    while (element && !test(element)) element = element.parent
    return element
  }
}

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
/** Their words are not markup. */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'template'])

/** What an element that opens closes, and where the look for it stops. */
const BLOCKS = 'address article aside blockquote div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main '
  + 'nav ol p pre section table ul'
type Closing = { ends: string[]; stops: string[] }
const CLOSES = new Map<string, Closing>([
  ...BLOCKS.split(' ')
    .map((tag): [string, Closing] => [tag, { ends: ['p'], stops: ['td', 'th', 'button', 'li', 'div'] }]),
  ['li', { ends: ['li'], stops: ['ul', 'ol'] }],
  ['dt', { ends: ['dt', 'dd'], stops: ['dl'] }],
  ['dd', { ends: ['dt', 'dd'], stops: ['dl'] }],
  ['tr', { ends: ['tr'], stops: ['table'] }],
  ['td', { ends: ['td', 'th'], stops: ['tr', 'table'] }],
  ['th', { ends: ['td', 'th'], stops: ['tr', 'table'] }],
  ['thead', { ends: ['thead', 'tbody', 'tfoot'], stops: ['table'] }],
  ['tbody', { ends: ['thead', 'tbody', 'tfoot'], stops: ['table'] }],
  ['tfoot', { ends: ['thead', 'tbody', 'tfoot'], stops: ['table'] }],
  ['option', { ends: ['option'], stops: ['select', 'optgroup'] }],
  ['optgroup', { ends: ['option', 'optgroup'], stops: ['select'] }],
])

/** What is left out, then a closing tag, then an opening one with its attributes. */
const TAG = new RegExp([
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[!?][^>]*>/,
  /<\/([a-z][^\s>/]*)[^>]*>/,
  /<([a-z][^\s>/]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/,
].map(part => part.source).join('|'), 'gi')
const ATTRIBUTE = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

const attributesOf = (element: HtmlElement, words: string, drawn = false): void => {
  for (const match of words.matchAll(ATTRIBUTE)) {
    // SVG keeps the case of its names, which its reader needs.
    const name = drawn ? match[1]! : match[1]!.toLowerCase()
    if (!element.attributes.has(name)) {
      element.attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''))
    }
  }
}

/** The most elements one page may have; the rest of a longer one is left out, and `complete` says so. */
const MOST = 30_000

export type HtmlDocument = { root: HtmlElement; body: HtmlElement; head: HtmlElement | null; complete: boolean }

/** Reads any words as HTML, as forgiving as a browser about ends that are missing. */
export const readHtml = (source: string): HtmlDocument => {
  let count = 0
  const root = new HtmlElement('html', count++)
  let open = root
  let at = 0
  let complete = true
  const words = (text: string, raw = false): void => {
    if (text) open.append({ kind: 'text', text: raw ? text : decodeEntities(text), parent: open })
  }
  const close = (tag: string): void => {
    const element = open.closest(item => item.tag === tag)
    if (element?.parent) open = element.parent
  }
  const start = (tag: string, attributes: string): void => {
    if (tag === 'html' || (tag === 'body' && root.elements.some(item => item.tag === 'body'))) {
      attributesOf(tag === 'html' ? root : root.elements.find(item => item.tag === 'body')!, attributes)
      return
    }
    if (tag === 'body') open = root
    const rule = CLOSES.get(tag)
    const ended = rule && open.closest(item => rule.ends.includes(item.tag) || rule.stops.includes(item.tag))
    if (rule && ended?.parent && rule.ends.includes(ended.tag)) open = ended.parent
    const element = new HtmlElement(tag, count++)
    open.append(element)
    const drawn = element.closest(item => item.tag === 'svg') !== null
    attributesOf(element, attributes, drawn)
    if (!VOID.has(tag) && !(drawn && /\/\s*$/.test(attributes))) open = element
  }
  TAG.lastIndex = 0
  for (let match = TAG.exec(source); match; match = TAG.exec(source)) {
    words(source.slice(at, match.index))
    at = TAG.lastIndex
    if (match[1]) close(match[1].toLowerCase())
    if (!match[2]) continue
    if (count > MOST) {
      complete = false
      at = source.length
      break
    }
    const tag = open.closest(item => item.tag === 'svg') ? match[2] : match[2].toLowerCase()
    start(tag, match[3] ?? '')
    if (!RAW.has(tag) || open.tag !== tag) continue
    const end = source.slice(at).search(new RegExp(`</${tag}[\\s>/]`, 'i'))
    const until = end < 0 ? source.length : at + end
    words(source.slice(at, until), tag === 'style' || tag === 'script')
    open = open.parent ?? root
    at = until
    TAG.lastIndex = until
  }
  words(source.slice(at))
  return { ...sorted(root, count), complete }
}

const HEAD = new Set(['head', 'title', 'meta', 'link', 'base', 'style', 'script'])

/** A fragment gets the body it left out. */
const sorted = (root: HtmlElement, key: number): Omit<HtmlDocument, 'complete'> => {
  const head = root.elements.find(item => item.tag === 'head') ?? null
  const found = root.elements.find(item => item.tag === 'body')
  const body = found ?? new HtmlElement('body', key)
  const loose = root.children.filter(child => child !== found && (child.kind === 'text' || !HEAD.has(child.tag)))
  root.children = root.children.filter(child => !loose.includes(child))
  if (!found) root.append(body)
  const before = loose.filter(child => child.kind === 'element' || child.text.trim())
  before.forEach(child => { child.parent = body })
  body.children = found ? [...body.children, ...before] : before
  return { root, body, head }
}
