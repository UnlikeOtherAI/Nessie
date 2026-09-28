/** A presentation graph, never a second store of agent configuration. */
export type TeamDiagramNode = { id: string; label: string; href?: string; temporary?: boolean; detail?: string }
export type TeamDiagramEdge = {
  from: string; to: string; label?: string; temporary?: boolean; disabled?: boolean
  /** A projection can name a data flow instead of the default assignment relationship. */
  relationship?: string
  detail?: string
}
export type TeamDiagramGraph = { nodes: TeamDiagramNode[]; edges: TeamDiagramEdge[] }

const MAX_NODES = 100
const MAX_EDGES = 200

/** Mermaid entities encode syntax as well as HTML, including an authored quote. */
const escapeLabel = (value: string): string => value
  .replace(/[&<>"`#\\\[\]{}|]/gu, (character) => `#${character.codePointAt(0)};`)
  .replace(/[\r\n]+/gu, ' ')

const wrapLabel = (value: string): string => {
  const lines: string[] = []
  let line = ''
  for (const word of value.split(/\s+/u)) {
    if (line.length + word.length > 34 && line) { lines.push(line); line = '' }
    line += `${line ? ' ' : ''}${word}`
  }
  if (line) lines.push(line)
  return lines.map(escapeLabel).join('\n')
}

/** Only our generated ids and syntax reach Mermaid, even for authored drafts. */
export const teamDiagramSource = (graph: TeamDiagramGraph): string => {
  if (graph.nodes.length > MAX_NODES || graph.edges.length > MAX_EDGES) throw new Error('Diagram too large')
  const ids = new Map(graph.nodes.map((node, index) => [node.id, `n${index}`]))
  const nodes = graph.nodes.map((node) => `  ${ids.get(node.id)}["${wrapLabel(node.label)}"]`)
  const edges = graph.edges.flatMap((edge) => {
    const from = ids.get(edge.from)
    const to = ids.get(edge.to)
    if (!from || !to) return []
    const label = edge.label ? `|"${escapeLabel(edge.label)}"|` : ''
    return [`  ${from} ${edge.temporary ? '-.->' : '-->'}${label} ${to}`]
  })
  return ['flowchart TD', ...nodes, ...edges].join('\n')
}

/**
 * Deliberately a small flowchart language: rectangles, names and labelled solid
 * or dashed arrows. Configuration, HTML, styles, links and callbacks have no
 * grammar production, so model text cannot change the renderer's trust level.
 * Parsing message syntax here is structural validation, never intent routing.
 */
export const parseTeamDiagram = (source: string): TeamDiagramGraph | null => {
  if (source.length > 30_000) return null
  const lines = source.trim().split(/\r?\n/u)
  if (!/^(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\s*;?$/u.test(lines.shift()?.trim() ?? '')) return null
  const nodes = new Map<string, TeamDiagramNode>()
  const edges: TeamDiagramEdge[] = []
  const nodePattern = /^([A-Za-z][\w-]*)(?:\[([^\]\r\n]*)\])?\s*/u
  const readNode = (text: string): { id: string; rest: string } | null => {
    const match = nodePattern.exec(text)
    if (!match?.[1]) return null
    const id = match[1]
    let label = match[2]?.trim()
    if (label?.startsWith('"') && label.endsWith('"')) label = label.slice(1, -1)
    if (label !== undefined && /[<>`]/u.test(label)) return null
    nodes.set(id, { ...nodes.get(id), id, label: label ?? nodes.get(id)?.label ?? id })
    return { id, rest: text.slice(match[0].length).trim() }
  }
  for (const raw of lines) {
    const line = raw.trim().replace(/;$/u, '').trim()
    if (!line || (line.startsWith('%%') && !line.startsWith('%%{'))) continue
    let current = readNode(line)
    if (!current) return null
    while (current.rest) {
      const arrow = /^(-->|-\.->)\s*(?:\|([^|]*)\|\s*)?/u.exec(current.rest)
      if (!arrow) return null
      const target = readNode(current.rest.slice(arrow[0].length))
      if (!target) return null
      const temporary = arrow[1] === '-.->'
      edges.push({ from: current.id, to: target.id, ...(arrow[2] ? { label: arrow[2] } : {}), temporary })
      if (temporary) nodes.set(target.id, { ...nodes.get(target.id)!, temporary: true })
      current = target
    }
    if (nodes.size > MAX_NODES || edges.length > MAX_EDGES) return null
  }
  return nodes.size ? { nodes: [...nodes.values()], edges } : null
}
