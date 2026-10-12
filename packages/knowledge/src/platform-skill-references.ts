import MarkdownIt from 'markdown-it'
import { posix } from 'node:path'
import { assertBundlePath, DocumentStructureError } from './document-primitives.js'

/** Markdown link syntax is structural. External citations stay text, never loader targets. */
export const platformSkillReferences = (document: { path: string; body: string }): string[] => {
  const result = new Set<string>()
  for (const block of new MarkdownIt().parse(document.body, {})) for (const token of block.children ?? []) {
    if (token.type !== 'link_open') continue
    const href = token.attrGet('href')
    if (!href || /^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//') || href.startsWith('#')) continue
    let target: string
    try { target = decodeURIComponent(href.split('#')[0]!) } catch {
      throw new DocumentStructureError('Invalid encoded skill reference')
    }
    if (!target.endsWith('.md') && !target.split(/[?#]/u)[0]!.endsWith('.md')) continue
    assertBundlePath(target)
    const path = posix.join(posix.dirname(document.path), target)
    assertBundlePath(path)
    result.add(path)
  }
  if (result.size > 50) throw new DocumentStructureError('A document supports at most 50 linked Markdown references')
  return [...result]
}

export const validatePlatformSkillReferences = (documents: readonly { path: string; body: string }[]): void => {
  const paths = new Set(documents.map((document) => document.path))
  for (const document of documents) for (const target of platformSkillReferences(document)) {
    if (!paths.has(target)) throw new DocumentStructureError(`Missing skill reference: ${document.path} → ${target}`)
  }
}
