import { teamDiagramNodeLines, teamDiagramNodeText, teamDiagramSource, type TeamDiagramGraph } from './team-diagram'

let serial = 0
let renderQueue: Promise<unknown> = Promise.resolve()

/** The space Mermaid leaves between a box and its text, on every side. */
const NODE_PADDING = 16
/** The two text styles of a box (styles.css): size and line height, in px. */
const NAME = { line: 16, size: 13 }
const CAPTION = { line: 14.5, size: 12 }
/** Between a name and what it does. */
const NAME_GAP = 3

/**
 * Draws a box's name lines in one style and its caption lines in another.
 * Mermaid spaces every line in ems of one size, so the smaller caption would
 * creep up into a wrapped name; each line is placed in px instead, with the
 * block centred in the box Mermaid measured.
 */
const placeNodeLines = (element: Element, names: number): void => {
  const lines = [...(element.querySelector('text')?.children ?? [])].filter((line) => line.tagName === 'tspan')
  const box = Number(element.querySelector('rect')?.getAttribute('height'))
  if (lines.length === 0 || !Number.isFinite(box)) return
  const captions = Math.max(0, lines.length - names)
  const height = Math.min(names, lines.length) * NAME.line + (captions ? NAME_GAP + captions * CAPTION.line : 0)
  let top = (box - 2 * NODE_PADDING - height) / 2
  lines.forEach((line, position) => {
    const style = position < names ? NAME : CAPTION
    if (position === names) top += NAME_GAP
    line.classList.add(style === NAME ? 'team-diagram-name' : 'team-diagram-caption')
    // The baseline: the line's leading above, then the font's ascent.
    line.setAttribute('y', (top + (style.line - style.size) / 2 + style.size * 0.8).toFixed(1))
    line.removeAttribute('dy')
    top += style.line
  })
}

/** Lazy loaded: normal messages and the agent's other tabs never load Mermaid. */
export const renderTeamDiagram = (graph: TeamDiagramGraph): Promise<string> => {
  const render = async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      layout: 'dagre',
      look: 'classic',
      suppressErrorRendering: true,
      theme: 'base',
      fontFamily: 'var(--font-family-body)',
      // Boxes are measured at the size the labels are drawn in (styles.css).
      themeVariables: { fontSize: '13px' },
      // Our own lines are the only wrapping: each one is then a name or a caption line.
      flowchart: {
        nodeSpacing: 45, rankSpacing: 60, padding: NODE_PADDING, useMaxWidth: false, wrappingWidth: 480,
      },
    })
    const { svg } = await mermaid.render(`team-diagram-${++serial}`, teamDiagramSource(graph))
    const document = new DOMParser().parseFromString(svg, 'image/svg+xml')
    if (document.querySelector('parsererror')) throw new Error('Invalid diagram SVG')
    // Defence in depth at the only HTML insertion boundary. No bound functions
    // from Mermaid are ever called. Only our own authorized node map navigates.
    document.querySelectorAll('script, foreignObject, image, a').forEach((node) => node.remove())
    document.querySelectorAll('*').forEach((node) => {
      for (const attribute of [...node.attributes]) {
        if (/^on/iu.test(attribute.name) || /href$/iu.test(attribute.name)) node.removeAttribute(attribute.name)
      }
    })
    document.querySelectorAll('.node').forEach((element) => {
      const index = /-flowchart-n(\d+)-\d+$/u.exec(element.id)?.[1]
      const node = index === undefined ? undefined : graph.nodes[Number(index)]
      if (!node) return
      element.setAttribute('data-team-node', node.id)
      if (node.temporary) element.classList.add('team-diagram-temporary')
      placeNodeLines(element, teamDiagramNodeLines(node).name.length)
      if (node.href) {
        element.setAttribute('role', 'link')
        element.setAttribute('tabindex', '0')
        const text = teamDiagramNodeText(node)
        element.setAttribute('aria-label', text.caption ? `${text.name}: ${text.caption}` : text.name)
      }
    })
    return new XMLSerializer().serializeToString(document.documentElement)
  }
  const result = renderQueue.then(render, render)
  renderQueue = result.catch(() => undefined)
  return result
}
