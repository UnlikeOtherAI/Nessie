import { headingAnchorText, type HeadingInfo } from '../../../../lib/collaboration-presence/document-anchor'

/** A heading element with its geometry relative to the body's top edge. */
export type DomHeading = HeadingInfo & { element: HTMLElement }

const HEADINGS = 'h1, h2, h3, h4, h5, h6'

/** The body's headings in document order, measured against the body's own box. */
export const readHeadings = (container: HTMLElement): DomHeading[] => {
  const origin = container.getBoundingClientRect().top
  const result: DomHeading[] = []
  for (const element of container.querySelectorAll<HTMLElement>(HEADINGS)) {
    const text = headingAnchorText(element.textContent ?? '')
    if (!text) continue
    const rect = element.getBoundingClientRect()
    result.push({
      element,
      text,
      level: Number(element.tagName.slice(1)) || 6,
      top: rect.top - origin,
      bottom: rect.bottom - origin,
    })
  }
  return result
}

/** The nearest ancestor that scrolls vertically, else null for the window. */
export const findScrollParent = (element: HTMLElement): HTMLElement | null => {
  let node: HTMLElement | null = element.parentElement
  while (node) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

/** The index of the last heading that precedes `node` in document order (or contains it), else -1. */
export const headingIndexBefore = (headings: DomHeading[], node: Node): number => {
  let found = -1
  for (let at = 0; at < headings.length; at += 1) {
    const heading = headings[at]
    if (!heading) break
    if (heading.element === node || heading.element.contains(node)) { found = at; continue }
    const position = heading.element.compareDocumentPosition(node)
    if (position & Node.DOCUMENT_POSITION_FOLLOWING) found = at
    else break
  }
  return found
}
