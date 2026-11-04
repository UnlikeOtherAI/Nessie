// A translated sentence that carries emphasis, code or a link.
//
// Prose is translated a whole paragraph at a time, because a sentence cut
// into fragments around a link cannot be put back together in another
// language's word order. The catalog marks the parts instead —
// `See the <link>privacy policy</link> for <strong>details</strong>.` — and
// the page supplies what a named tag becomes. A translator moves the tags
// with the words; the link's address stays in the code, out of their reach.

import { Fragment, type ReactNode } from 'react'

type Render = (children: ReactNode) => ReactNode

const builtIn: Record<string, Render> = {
  b: (children) => <b>{children}</b>,
  code: (children) => <code>{children}</code>,
  em: (children) => <em>{children}</em>,
  strong: (children) => <strong>{children}</strong>,
}

type Node = string | { tag: string; children: Node[] }

const tagPattern = /<(\/?)([a-zA-Z][\w-]*)\s*(\/?)>/g

/** Parses `<tag>…</tag>` and `<br/>`. An unbalanced tag is kept as text rather than lost. */
export const parseRich = (text: string): Node[] => {
  const root: Node[] = []
  const stack: { tag: string; children: Node[] }[] = []
  const current = () => stack.at(-1)?.children ?? root
  let last = 0
  for (const match of text.matchAll(tagPattern)) {
    const [whole, closing, tag = '', selfClosing] = match
    const index = match.index ?? 0
    if (index > last) current().push(text.slice(last, index))
    last = index + whole.length
    if (selfClosing) current().push({ children: [], tag })
    else if (!closing) stack.push({ children: [], tag })
    else if (stack.at(-1)?.tag === tag) {
      const node = stack.pop()!
      current().push(node)
    } else current().push(whole)
  }
  if (last < text.length) current().push(text.slice(last))
  // Anything left open is flattened back into text, tags and all.
  while (stack.length) {
    const open = stack.pop()!
    current().push(`<${open.tag}>`, ...open.children)
  }
  return root
}

const render = (nodes: Node[], tags: Record<string, Render>): ReactNode[] =>
  nodes.map((node, index) => {
    if (typeof node === 'string') return node
    if (node.tag === 'br') return <br key={index} />
    const tag = tags[node.tag] ?? builtIn[node.tag]
    const children = render(node.children, tags)
    return <Fragment key={index}>{tag ? tag(children) : children}</Fragment>
  })

export const Rich = ({ tags = {}, text }: { tags?: Record<string, Render>; text: string }) => (
  <>{render(parseRich(text), tags)}</>
)
