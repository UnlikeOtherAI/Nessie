import { DESIGN_TARGET_HTML_MAX } from '@nessie/schemas'

/** What a chosen element is, for its name in the message box. Each has a translation. */
export type PickedKind = 'button' | 'field' | 'form' | 'heading' | 'link' | 'list' | 'menu' | 'picture' | 'section' | 'text'

/** Marks inside a line of text and the parts of a drawing: a person means the whole thing around them. */
const PARTS = new Set(['ABBR', 'B', 'BR', 'CODE', 'EM', 'I', 'MARK', 'OPTION', 'SMALL', 'SOURCE', 'SPAN', 'STRONG',
  'SUB', 'SUP', 'TIME', 'U', 'WBR'])
const KINDS: Record<string, PickedKind> = {
  A: 'link', BUTTON: 'button', FIELDSET: 'form', FIGURE: 'picture', FORM: 'form', IMG: 'picture', INPUT: 'field',
  LABEL: 'field', LI: 'text', NAV: 'menu', OL: 'list', P: 'text', PICTURE: 'picture', SELECT: 'field', SVG: 'picture',
  TEXTAREA: 'field', UL: 'list', VIDEO: 'picture', BLOCKQUOTE: 'text', TD: 'text', TH: 'text', DT: 'text', DD: 'text',
}

const outermostSvg = (element: Element): Element => {
  let svg = element.closest('svg')
  while (svg?.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg')
  return svg ?? element
}

/** What can be chosen on a page, and what it is called. A website is read by its tags, a wireframe by its nodes. */
export type PageParts = {
  /** The element a person means at this place on the page, or null on the page's own background. */
  at: (element: Element | null) => Element | null
  describe: (element: Element) => { kind: PickedKind; words: string }
  /** The next part of the page out from this one that is really larger, or null at the page itself. */
  wider: (element: Element) => Element | null
  /** The element as the file writes it. `restore` turns a piece of the drawn page back into that. */
  written: (element: Element, restore: (html: string) => string) => string
}

/** The element a person means at this place on the page, or null on the page's own background. */
export const pickableAt = (at: Element | null): Element | null => {
  let element = at ? outermostSvg(at) : null
  while (element?.parentElement && PARTS.has(element.tagName)) element = element.parentElement
  return element && element !== element.ownerDocument.body && element !== element.ownerDocument.documentElement
    ? element : null
}

/** Walks out from this element. `counts` says which of the ones around it can be chosen. */
export const widerThan = (element: Element, counts: (around: Element) => boolean = () => true): Element | null => {
  const own = element.getBoundingClientRect()
  let around = element.parentElement
  while (around && around !== around.ownerDocument.body) {
    const box = around.getBoundingClientRect()
    if (counts(around) && (box.width > own.width + 4 || box.height > own.height + 4)) return around
    around = around.parentElement
  }
  return null
}

export const pickedWords = (text: string | null | undefined, limit = 48): string => {
  const plain = (text ?? '').replace(/\s+/g, ' ').trim()
  return plain.length > limit ? `${plain.slice(0, limit - 1).trimEnd()}…` : plain
}

/** The words of a part, a space between those of the parts inside it. */
export const wordsIn = (element: Element): string => {
  const words: string[] = []
  const walk = (parent: Element) => parent.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) words.push(node.textContent ?? '')
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const { tagName } = node as Element
      const inline = PARTS.has(tagName) && tagName !== 'BR'
      if (!inline) words.push(' ')
      walk(node as Element)
      if (!inline) words.push(' ')
    }
  })
  walk(element)
  return words.join('')
}

export const describePicked = (element: Element): { kind: PickedKind; words: string } => {
  const heading = /^H[1-6]$/.test(element.tagName)
  const looksPressable = element.tagName === 'A' && element.ownerDocument.defaultView
    ?.getComputedStyle(element).display !== 'inline'
  const kind = heading ? 'heading' : looksPressable ? 'button' : KINDS[element.tagName.toUpperCase()] ?? 'section'
  const picture = element.matches('img') ? element : element.querySelector('img')
  const name = kind === 'picture' ? picture?.getAttribute('alt')
    : kind === 'field' ? element.closest('label')?.textContent ?? element.getAttribute('aria-label')
      ?? element.getAttribute('placeholder') ?? element.getAttribute('name')
      : kind === 'section' || kind === 'form' || kind === 'menu' || kind === 'list'
        ? wordsIn(element.querySelector('h1,h2,h3,h4,h5,h6') ?? element)
        : wordsIn(element)
  return { kind, words: pickedWords(name) }
}

/** The element as the file writes it, short enough to go with a message: its start says where it is. */
export const excerptOf = (html: string): string =>
  html.length <= DESIGN_TARGET_HTML_MAX ? html : `${html.slice(0, DESIGN_TARGET_HTML_MAX - 1)}…`

export const HTML_PARTS: PageParts = {
  at: pickableAt, describe: describePicked, wider: (element) => widerThan(element),
  written: (element, restore) => restore(element.outerHTML),
}
