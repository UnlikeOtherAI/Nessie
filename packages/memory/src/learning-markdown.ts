import { PROCEDURE_ANCHORS, SECTION_TITLES, TEMPLATE_ANCHORS, validateProcedureMarkdown,
  type LearnedDocumentRole } from '@remember-ninja/learning'

/** Add markup only to a complete, unambiguous sectioned model answer. Never invent section bodies. */
export const canonicalLearningMarkdown = (content: string, role: LearnedDocumentRole): string => {
  if (validateProcedureMarkdown(content, role).length === 0) return content
  const required: ReadonlyArray<(typeof PROCEDURE_ANCHORS)[number]> =
    role === 'procedure' ? PROCEDURE_ANCHORS : TEMPLATE_ANCHORS
  const lines = content.replace(/\r\n?/gu, '\n').split('\n')
  const headings: Array<{ index: number; anchor: (typeof PROCEDURE_ANCHORS)[number] }> = []
  const anchored = new Set<string>()
  let fence: { character: string; length: number } | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(line)
    if (marker) {
      if (!fence) fence = { character: marker[1]![0]!, length: marker[1]!.length }
      else if (marker[1]![0] === fence.character && marker[1]!.length >= fence.length && !marker[2]!.trim()) {
        fence = null
      }
      continue
    }
    if (fence) continue
    const existing = /^<a id="([a-z-]+)"><\/a>$/u.exec(line.trim())
    if (existing) {
      const anchor = required.find(value => value === existing[1])
      if (!anchor || anchored.has(anchor)) return content
      let next = index + 1
      while (next < lines.length && !lines[next]!.trim()) next += 1
      if (lines[next] !== '## ' + SECTION_TITLES[anchor]) return content
      anchored.add(anchor)
      continue
    }
    // Do not interpret headings hidden inside HTML blocks/comments.
    if (line.trimStart().startsWith('<')) return content
    const heading = /^## (.+?)\s*$/u.exec(line)
    const anchor = heading && required.find(value => SECTION_TITLES[value] === heading[1])
    if (anchor) headings.push({ index, anchor })
  }
  if (fence || headings.length !== required.length
    || headings.some((heading, index) => heading.anchor !== required[index])) return content
  const missing = new Map(headings.filter(heading => !anchored.has(heading.anchor))
    .map(heading => [heading.index, heading.anchor]))
  const rendered = lines.flatMap((line, index) => {
    const anchor = missing.get(index)
    return anchor ? ['<a id="' + anchor + '"></a>', line] : [line]
  }).join('\n')
  return validateProcedureMarkdown(rendered, role).length === 0 ? rendered : content
}
