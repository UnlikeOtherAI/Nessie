/*
 * The two element builders every render file uses. No innerHTML anywhere:
 * the team's words and the visitor's messages are text nodes, and the marks
 * are built through the SVG namespace from path data.
 */

export type Attrs = Record<string, string | number | boolean | undefined>
export type Child = Node | string | null | false | undefined

export const h = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Attrs = {},
  children: readonly Child[] = [],
): HTMLElementTagNameMap[K] => {
  const element = doc.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue
    element.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    element.append(child)
  }
  return element
}

const SVG = 'http://www.w3.org/2000/svg'

/** A mark on the 24 × 24 grid as a 2 px outline stroke in the current colour. */
export const svgMark = (doc: Document, path: string, size = 24): SVGSVGElement => {
  const svg = doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const shape = doc.createElementNS(SVG, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  return svg
}
