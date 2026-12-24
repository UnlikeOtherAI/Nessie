/** Reads one line of flow YAML: its entries at the top level, and how many brackets it leaves open. */
const scan = (flow: string): { entries: string[]; open: number } => {
  const entries: string[] = []
  let open = 0
  let quote = ''
  let from = 0
  for (let at = 0; at < flow.length; at += 1) {
    const char = flow[at]!
    if (quote) {
      if (char === '\\' && quote === '"') at += 1
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '{' || char === '[') open += 1
    else if (char === '}' || char === ']') open -= 1
    else if (char === ',' && open === 0) {
      entries.push(flow.slice(from, at).trim())
      from = at + 1
    }
  }
  return { entries: [...entries, flow.slice(from).trim()].filter(Boolean), open: quote ? 1 : open }
}

const NODE = /^( *)- \{(.*)$/
/** A node with its entries on one line, as in braces, and no brace before them. */
const BARE = /^( *)- (id: *[\w-]+ *,.*)$/
const KEY = /^ *[a-z]\w*:(?: |$)/i
const indentOf = (line: string): number => line.length - line.trimStart().length

type NodeLine = { column: number; entries: string[]; staysOpen: boolean }

/** The entries of a node that YAML cannot read where it stands, or null for any other line. */
const readNode = (line: string, next: string, afterNext: string): NodeLine | null => {
  const read = (column: number, flow: string, staysOpen: boolean, last: string[] = []): NodeLine | null => {
    const { entries, open } = scan(flow)
    return open === 0 && entries.length > 0 ? { column, entries: [...entries, ...last], staysOpen } : null
  }
  const bare = BARE.exec(line)
  if (bare) return read(bare[1]!.length, bare[2]!, false) ?? read(bare[1]!.length, bare[2]!.replace(/\}$/, ''), false)
  const node = NODE.exec(line)
  if (!node) return null
  const column = node[1]!.length
  const flow = node[2]!
  const inBraces = flow.replace(/,? *children: *$/, '')
  if (inBraces !== flow) {
    return indentOf(next) > column && next.trimStart().startsWith('- ')
      ? read(column, inBraces, true, ['children:']) : null
  }
  if (indentOf(next) !== column + 2 || !KEY.test(next)) return null
  const closed = flow.endsWith('}') ? read(column, flow.slice(0, -1), false) : null
  // Braces may go on over several lines, but not without a comma, nor around a list with dashes.
  const cannotGoOn = !flow.endsWith(',') || next.trim() === 'children:' && afterNext.trimStart().startsWith('- ')
  return closed ?? (cannotGoOn ? read(column, flow, true) : null)
}

/**
 * Wireframe YAML in which a node written in braces also has lines of its own:
 *
 *     - {id: order, component: form, props: {submit: "Order"}}
 *       children:
 *
 * whose braces stay open around those lines, or whose first brace is missing.
 * Models write all three. YAML reads none, and each can mean only one thing, so
 * the entries of such a node get lines of their own. Any other text comes back
 * as it is.
 */
export const settleNodeLines = (text: string): string => {
  if (!text.includes('- {') && !text.includes('- id:')) return text
  const lines = text.split('\n')
  const settled: string[] = []
  /** Nodes whose brace is still to be closed: the column of the dash, and brackets left open since. */
  const around: { column: number; open: number }[] = []
  const written = lines.flatMap((line, index) => line.trim() === '' ? [] : [index])
  let passed = 0
  lines.forEach((line, index) => {
    while (passed < written.length && written[passed]! <= index) passed += 1
    const outer = around.at(-1)
    if (outer) {
      if (outer.open === 0 && /^ *\},?\s*$/.test(line)) return void around.pop()
      if (outer.open === 0 && line.trim() !== '' && indentOf(line) <= outer.column) around.pop()
      else outer.open = Math.max(0, outer.open + scan(line).open)
    }
    const after = (step: number): string => lines[written[passed + step] ?? -1] ?? ''
    const node = readNode(line.trimEnd(), after(0), after(1))
    if (!node) return void settled.push(line)
    if (node.staysOpen) {
      // The bracket this line leaves open is the node's own.
      if (outer && around.includes(outer)) outer.open = Math.max(0, outer.open - 1)
      around.push({ column: node.column, open: 0 })
    }
    settled.push(...node.entries.map((entry, at) => `${' '.repeat(node.column)}${at === 0 ? '- ' : '  '}${entry}`))
  })
  return settled.join('\n')
}
