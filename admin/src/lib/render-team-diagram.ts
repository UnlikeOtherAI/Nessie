import { teamDiagramSource, type TeamDiagramGraph } from './team-diagram'

let serial = 0
let renderQueue: Promise<unknown> = Promise.resolve()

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
      flowchart: { nodeSpacing: 40, rankSpacing: 64, padding: 18, useMaxWidth: false },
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
      if (node.href) {
        element.setAttribute('role', 'link')
        element.setAttribute('tabindex', '0')
        element.setAttribute('aria-label', node.label)
      }
    })
    return new XMLSerializer().serializeToString(document.documentElement)
  }
  const result = renderQueue.then(render, render)
  renderQueue = result.catch(() => undefined)
  return result
}
