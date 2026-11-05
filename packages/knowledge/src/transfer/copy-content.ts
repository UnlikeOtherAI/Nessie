import { parseFragment, type DefaultTreeAdapterMap } from 'parse5'

/** Preserve rich document markup while retargeting embedded files to their copies. */
export const rewriteCopiedFileReferences = (body: string, files: ReadonlyMap<string, string>): string => {
  const edits: { start: number; end: number; text: string }[] = []
  const visit = (node: DefaultTreeAdapterMap['node']): void => {
    if ('attrs' in node) {
      for (const attr of node.attrs) {
        if (attr.name !== 'src' && attr.name !== 'href') continue
        const match = /^\/api\/attachments\/([0-9a-f-]{36})([/?#].*)?$/i.exec(attr.value)
        const copied = match?.[1] ? files.get(match[1]) : undefined
        const location = node.sourceCodeLocation?.attrs?.[attr.name]
        if (copied && location) edits.push({ start: location.startOffset, end: location.endOffset,
          text: `${attr.name}="/api/attachments/${copied}${(match?.[2] ?? '').replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"` })
      }
      if (node.tagName === 'template' && 'content' in node) visit(node.content as DefaultTreeAdapterMap['documentFragment'])
    }
    if ('childNodes' in node) for (const child of node.childNodes) visit(child)
  }
  visit(parseFragment(body, { sourceCodeLocationInfo: true }))
  let rewritten = body
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    rewritten = rewritten.slice(0, edit.start) + edit.text + rewritten.slice(edit.end)
  }
  return rewritten
}
