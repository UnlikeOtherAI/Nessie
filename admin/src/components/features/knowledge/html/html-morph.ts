import { pickedWords, wordsIn } from './html-pick'

/** Two nodes hold the same place when one can be turned into the other without replacing it. */
const samePlace = (live: Node, next: Node): boolean =>
  live.nodeType === next.nodeType && live.nodeName === next.nodeName

const syncAttributes = (live: Element, next: Element): boolean => {
  let changed = false
  for (const { name } of [...live.attributes]) {
    if (!next.hasAttribute(name)) { live.removeAttribute(name); changed = true }
  }
  for (const attribute of [...next.attributes]) {
    if (live.getAttribute(attribute.name) === attribute.value) continue
    live.setAttributeNode(live.ownerDocument.importNode(attribute, true))
    changed = true
  }
  return changed
}

const syncNode = (live: Node, next: Node, touched: Set<Element>): void => {
  if (live.isEqualNode(next)) return
  if (live.nodeType !== Node.ELEMENT_NODE) {
    live.nodeValue = next.nodeValue
    if (live.parentElement) touched.add(live.parentElement)
    return
  }
  const element = live as Element
  if (syncAttributes(element, next as Element)) touched.add(element)
  syncChildren(element, next as Element, touched)
}

/** Above this many pairs the two lists are matched by position alone. */
const COMPARED_PAIRS = 40_000

/** What an element is known by from one version of the page to the next. Text has nothing of the kind. */
const signature = (node: Node): string | null => {
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const { className, id, localName } = node as Element
  return `${localName}#${id || `.${String(className)}`}`
}

/** The elements both lists have, in order: the longest such list, as pairs of places. */
const inBoth = (have: readonly Node[], want: readonly Node[]): [number, number][] => {
  if (have.length * want.length > COMPARED_PAIRS) return []
  const [mine, theirs] = [have.map(signature), want.map(signature)]
  const same = (i: number, j: number): boolean => mine[i] !== null && mine[i] === theirs[j]
  const longest = Array.from({ length: have.length + 1 }, () => new Uint16Array(want.length + 1))
  for (let i = have.length - 1; i >= 0; i -= 1) {
    for (let j = want.length - 1; j >= 0; j -= 1) {
      longest[i]![j] = same(i, j) ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!)
    }
  }
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < have.length && j < want.length;) {
    if (same(i, j)) pairs.push([i++, j++])
    else if (longest[i + 1]![j]! >= longest[i]![j + 1]!) i += 1
    else j += 1
  }
  return pairs
}

/** Makes one stretch of the list the other, place by place. What is new goes in before `after`. */
const syncStretch = (
  live: Element, have: readonly Node[], want: readonly Node[], after: Node | null, touched: Set<Element>,
): void => {
  for (let index = 0; index < Math.max(have.length, want.length); index += 1) {
    const current = have[index]
    const target = want[index]
    if (current && target && samePlace(current, target)) { syncNode(current, target, touched); continue }
    if (target) {
      const added = live.ownerDocument.importNode(target, true)
      live.insertBefore(added, current ?? after)
      if (added.nodeType === Node.ELEMENT_NODE) touched.add(added as Element)
      else if (added.nodeValue?.trim()) touched.add(live)
    }
    if (current) live.removeChild(current)
  }
}

/**
 * What did not change at either end of the list stays as it is. In between,
 * elements known from before keep their place, so a header put above the page
 * moves nothing else, and what lies between those is matched by position.
 */
const syncChildren = (live: Element, next: Element, touched: Set<Element>): void => {
  const have = [...live.childNodes]
  const want = [...next.childNodes]
  let start = 0
  while (start < have.length && start < want.length && have[start]!.isEqualNode(want[start]!)) start += 1
  let kept = 0
  while (kept < have.length - start && kept < want.length - start
    && have[have.length - 1 - kept]!.isEqualNode(want[want.length - 1 - kept]!)) kept += 1
  const after = have[have.length - kept] ?? null
  const old = have.slice(start, have.length - kept)
  const fresh = want.slice(start, want.length - kept)
  let [i, j] = [0, 0]
  for (const [here, there] of inBoth(old, fresh)) {
    syncStretch(live, old.slice(i, here), fresh.slice(j, there), old[here]!, touched)
    syncNode(old[here]!, fresh[there]!, touched)
    i = here + 1
    j = there + 1
  }
  syncStretch(live, old.slice(i), fresh.slice(j), after, touched)
}

/**
 * Turns the document on screen into `next` by changing only what differs. The
 * page is not loaded again: its scroll position, pictures and fonts stay, and
 * text that is still being written grows in place.
 *
 * Returns the elements that changed, in the order they stand on the page.
 */
export const morphDocument = (live: Document, next: Document): Element[] => {
  const touched = new Set<Element>()
  syncAttributes(live.documentElement, next.documentElement)
  syncAttributes(live.head, next.head)
  syncChildren(live.head, next.head, new Set())
  if (syncAttributes(live.body, next.body)) touched.add(live.body)
  syncChildren(live.body, next.body, touched)
  // What a template holds is no child of it, and two that hold different things count as equal.
  const held = next.querySelectorAll('template')
  live.querySelectorAll('template').forEach((template, index) => {
    const { innerHTML } = held[index] ?? template
    if (template.innerHTML !== innerHTML) template.innerHTML = innerHTML
  })
  return [...touched].filter((element) => element.isConnected)
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
}

const REPLACED = 'img, picture, svg, video, canvas, hr, input, button, select, textarea'

/** Whether a person would see anything on this page: words, a picture or a control. */
export const hasVisibleContent = (body: HTMLElement): boolean => {
  if (body.querySelector(REPLACED)) return true
  const words = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT, (node) =>
    node.nodeValue?.trim() && !node.parentElement?.closest('style, script, template, title')
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
  return words.nextNode() !== null
}

/** What draws or plays only once the page runs, so the still page cannot show it. */
const RUNS_ALONE = 'script, iframe, object, embed, audio'

/** Whether nothing is on this page as it was written: nothing to see, and nothing that would draw when it runs. */
export const isBlankPage = (body: HTMLElement): boolean =>
  !hasVisibleContent(body) && !body.ownerDocument.querySelector(RUNS_ALONE)

/** The title or section the text at the end of the page stands under, to say what is being written. */
export const headingBefore = (element: Element | undefined): string | null => {
  if (!element) return null
  const headings = [...element.ownerDocument.querySelectorAll('h1, h2')].filter((heading) =>
    heading === element || heading.contains(element) || element.contains(heading)
      || Boolean(heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING))
  const last = headings.at(-1)
  return last ? pickedWords(wordsIn(last), 80) || null : null
}
