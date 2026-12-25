import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { createHtmlAssetReader, teamPageFiles, type HtmlAssetCache } from './html-file-assets'

const PREVIEW_POLICY = "default-src 'none'; img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src 'unsafe-inline' blob:; script-src 'none'; base-uri about:; form-action 'none'"

/**
 * What every drawn page starts with: its policy, and an address of its own.
 * Without one `#prices` would lead to Nessie's address with that at the end.
 */
const PREVIEW_HEAD = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_POLICY}"><base href="about:srcdoc">`

/** The empty, sealed page every preview is drawn into. */
export const HTML_PREVIEW_SHELL = `<!DOCTYPE html><html><head>${PREVIEW_HEAD}</head><body></body></html>`

export type PreparedHtml = {
  /** Every file the page links to is in it. A draft is drawn before they have all arrived. */
  complete: boolean
  /** The page as it is drawn: parsed, sealed and with its own files linked. */
  document: Document
  html: string
  restore: (html: string) => string
  /** The text this document was prepared from. */
  source: string
}

/**
 * `source` with the inside of its `<body>` replaced by `body`, and every other
 * byte left as it was written: the doctype, the head, the indentation, the
 * closing tags. A file whose body tags cannot be found in the text, or whose
 * spliced text no longer parses to the same head and body, is written out
 * whole from the parsed document, which is correct but reformats it.
 */
export const replaceHtmlBody = (source: string, body: string): string => {
  const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
  const original = parse(source)
  const head = original.head.innerHTML
  original.body.innerHTML = body
  const expected = original.body.innerHTML
  const open = /<body\b[^>]*>/i.exec(source)
  const close = source.toLowerCase().lastIndexOf('</body')
  if (open && close >= open.index + open[0].length) {
    // A browser keeps the blank space written after `</body>` inside the body
    // it parses, so the edited body ends with it. It stays where it was written.
    const after = source.slice(close).replace(/<\/(?:body|html)\s*>/gi, '').replace(/\r\n?/g, '\n')
    const blank = after !== '' && after.trim() === '' && body.endsWith(after)
    const inner = blank ? body.slice(0, body.length - after.length) : body
    const written = source.includes('\r\n') ? inner.replace(/\n/g, '\r\n') : inner
    const spliced = `${source.slice(0, open.index + open[0].length)}${written}${source.slice(close)}`
    const check = parse(spliced)
    if (check.head.innerHTML === head && check.body.innerHTML === expected) return spliced
  }
  return `<!DOCTYPE html>\n${original.documentElement.outerHTML}`
}

/** Names a file the page is drawn with. A link's `href` is only where it leads. */
const FILE_ATTRIBUTES = new Set(['href', 'poster', 'src'])
const isLink = (node: Element): boolean => /^(?:a|area)$/i.test(node.localName)
const RUNS = /^\s*(?:javascript|vbscript):/i
const LEADS_AWAY = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i

/** Whether the drawn page goes without this attribute, or with an address of ours in it. */
const takenOut = (node: Element, { name, value }: Attr): boolean => {
  if (name.startsWith('on') || RUNS.test(value)) return true
  if (name === 'srcset') return !value.includes('data:')
  if (isLink(node)) return (name === 'href' || name === 'xlink:href') && LEADS_AWAY.test(value)
  return FILE_ATTRIBUTES.has(name) && !/^(?:#|data:|$)/.test(value)
}

/** A link off the page keeps its look, with an address no browser can follow; `linkedTo` reads it. */
const heldLink = (href: string): string => `./${href.trim()}`
export const linkedTo = (link: Element): string => {
  const href = link.getAttribute('href')!.trim()
  return href.startsWith('./') && LEADS_AWAY.test(href.slice(2)) ? href.slice(2) : href
}

/**
 * The page as it is drawn: without its scripts, and with its own files linked.
 * With `late` it does not wait for those: see `createHtmlAssetReader`.
 */
export const prepareHtmlFile = async (
  source: string,
  page: KnowledgePageRecord,
  pages: KnowledgePageRecord[],
  token: string | null,
  cache: HtmlAssetCache,
  late?: (task: Promise<string | null>) => void,
): Promise<PreparedHtml> => {
  let complete = true
  const files = teamPageFiles(page, pages, token)
  const { asset, rewriteCss, root } = createHtmlAssetReader(files, cache, late && ((task) => {
    complete = false
    late(task)
  }))
  const { originals } = cache
  const doc = new DOMParser().parseFromString(source, 'text/html')
  // Keep active markup out of the visual editor. Opaque placeholders let a
  // visual text edit round-trip the original scripts and event attributes.
  // A form is drawn like the rest: the page's own policy lets none be sent.
  const { marker } = cache
  const removed = new Map<string, Element>()
  doc.querySelectorAll('script, iframe, frame, object, embed, base, meta[http-equiv]').forEach(node => {
    if (!doc.contains(node)) return
    const key = `${marker}-${removed.size}`
    removed.set(key, node)
    node.replaceWith(doc.createComment(key))
  })
  const linked: Promise<void>[] = []
  doc.querySelectorAll('*').forEach((node) => {
    const own = [...node.attributes]
    const taken = own.filter((attribute) => takenOut(node, attribute))
    if (taken.length) {
      const key = cache.written.keep(own.map((attribute) => attribute.cloneNode() as Attr))
      for (const attribute of taken) node.removeAttributeNode(attribute)
      node.setAttribute(marker, key)
    }
    const style = node.getAttribute('style')
    if (style) linked.push(rewriteCss(style, root).then((value) => { node.setAttribute('style', value) }))
    for (const { name, value } of taken) {
      if (!FILE_ATTRIBUTES.has(name)) continue
      if (isLink(node)) {
        if (!RUNS.test(value)) node.setAttribute(name, heldLink(value))
        continue
      }
      linked.push(asset(value, root).then((url) => {
        if (url) node.setAttribute(name, url)
      }))
    }
    const srcset = taken.find(({ name }) => name === 'srcset')?.value
    if (srcset) {
      linked.push(Promise.all(srcset.split(',').map(async (entry) => {
        const [raw, descriptor] = entry.trim().split(/\s+/, 2)
        const url = raw ? await asset(raw, root) : null
        return url ? `${url}${descriptor ? ` ${descriptor}` : ''}` : null
      })).then((candidates) => {
        const available = candidates.filter(Boolean)
        if (available.length) node.setAttribute('srcset', available.join(', '))
      }))
    }
  })
  for (const style of [...doc.querySelectorAll('style')]) {
    linked.push(rewriteCss(style.textContent ?? '', root).then((value) => { style.textContent = value }))
  }
  await Promise.all(linked)
  doc.head.insertAdjacentHTML('afterbegin', PREVIEW_HEAD)
  return {
    complete,
    document: doc,
    source,
    html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`,
    restore: (html) => {
      let restored = html
      for (const [url, raw] of originals) restored = restored.replaceAll(url, raw)
      // Template contents stay inert while reconstructing the saved source.
      const template = document.createElement('template')
      template.innerHTML = restored
      for (const node of template.content.querySelectorAll(`[${marker}]`)) {
        const written = cache.written.get(node.getAttribute(marker)!)
        node.removeAttribute(marker)
        const drawn = [...node.attributes]
        for (const attribute of drawn) node.removeAttributeNode(attribute)
        // What was taken out goes back as it was, in its place; the rest may have been edited on the page.
        for (const attribute of written) {
          const kept = takenOut(node, attribute) ? attribute.cloneNode() as Attr
            : drawn.find(({ name }) => name === attribute.name)
          if (kept) node.setAttributeNode(kept)
        }
        for (const attribute of drawn) {
          if (!written.some(({ name }) => name === attribute.name)) node.setAttributeNode(attribute)
        }
      }
      const comments = document.createTreeWalker(template.content, NodeFilter.SHOW_COMMENT)
      const replacements: [Comment, Element][] = []
      while (comments.nextNode()) {
        const comment = comments.currentNode as Comment
        const original = removed.get(comment.data)
        if (original) replacements.push([comment, original])
      }
      for (const [comment, original] of replacements) comment.replaceWith(original.cloneNode(true))
      return template.innerHTML
    },
  }
}
