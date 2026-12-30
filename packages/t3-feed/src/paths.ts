import {
  absoluteFilePathMatches, bareThreadLinks, extractInlineCodeSpans, extractMarkdownLinkHrefs,
  inlineCodeFileLinkRegexFor, isInlineCodeFileLink, parseThreadLinkHref, resolveMarkdownLinkPresentation,
  safeDecodeURIComponent,
} from '../upstream/t3.js'

/** Files become chips. A bare thread URL carries its own link instead, only inside a plain text run. */
export type PathChip = { readonly label: string; readonly icon: string; readonly bare?: true; readonly thread?: true }
/** A file uses a decoded path or its inline name. A thread keeps the original escaped address. */
export type Paths = Readonly<Record<string, PathChip>>

const CODE = inlineCodeFileLinkRegexFor(undefined)
const chip = (href: string): PathChip | null => {
  const link = resolveMarkdownLinkPresentation(href)
  return link.kind === 'file' ? { label: link.label, icon: link.icon } : null
}

export type Named = { readonly paths?: Paths }

/** The files and thread links in the Markdown. A thread keeps its exact address, including percent escapes. */
export const pathsIn = (markdown: string): Named => {
  const found = new Map<string, PathChip>()
  const add = (key: string, href: string, bare = false): void => {
    const file = found.has(key) ? null : chip(href)
    if (file) found.set(key, bare ? { ...file, bare: true } : file)
  }
  for (const href of extractMarkdownLinkHrefs(markdown)) {
    if (parseThreadLinkHref(href)) found.set(href, { label: href, icon: 'message', thread: true })
    else add(safeDecodeURIComponent(href), href)
  }
  for (const code of extractInlineCodeSpans(markdown)) if (isInlineCodeFileLink(code, CODE)) add(code, code)
  // A link's own address is not words in the text.
  for (const { href, path } of absoluteFilePathMatches(markdown)) {
    if (!found.has(safeDecodeURIComponent(path))) add(path, href, true)
  }
  for (const href of bareThreadLinks(markdown)) {
    found.set(href, { label: href, icon: 'message', bare: true, thread: true })
  }
  return found.size ? { paths: Object.fromEntries(found) } : {}
}

/** Reads each text once: a session is drawn again for every word that arrives. */
export class PathReader {
  private known = new Map<string, Named>()
  private used = new Map<string, Named>()

  readonly read = (markdown: string): Named => {
    const named = this.known.get(markdown) ?? pathsIn(markdown)
    this.used.set(markdown, named)
    return named
  }

  /** Forgets the texts no row has had since the last call. */
  settle(): void {
    this.known = this.used
    this.used = new Map()
  }
}
