import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { getBaseUrl } from '../../../lib/api-client'

const VIRTUAL_ORIGIN = 'https://nessie-document.invalid'
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_ASSETS = 64

export type PreparedHtml = {
  html: string
  restore: (html: string) => string
  /** The text this document was prepared from. */
  source: string
}

/**
 * The files one viewer has already fetched for its previews. A live preview
 * prepares the same document again after every edit, and each of its
 * stylesheets and pictures is fetched once, not once per edit.
 */
export type HtmlAssetCache = {
  /** Keeps a fetched file as an object URL. Null once the viewer has gone. */
  keep: (file: Blob, raw: string) => string | null
  /** Object URL to the link text it replaced, for restoring a saved document. */
  originals: Map<string, string>
  pending: Map<string, Promise<string | null>>
  release: () => void
}

export const createHtmlAssetCache = (): HtmlAssetCache => {
  const urls: string[] = []
  const originals = new Map<string, string>()
  let released = false
  return {
    keep: (file, raw) => {
      if (released) return null
      const url = URL.createObjectURL(file)
      urls.push(url)
      originals.set(url, raw)
      return url
    },
    originals,
    pending: new Map(),
    release: () => {
      released = true
      for (const url of urls.splice(0)) URL.revokeObjectURL(url)
    },
  }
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

// The browser cannot send the bearer token for an iframe's relative requests.
// Resolve only file nodes in this space, then replace their links with fetched
// object URLs. Every fetch still passes the normal page/version access check.
export const prepareHtmlFile = async (
  source: string,
  page: KnowledgePageRecord,
  pages: KnowledgePageRecord[],
  token: string | null,
  cache: HtmlAssetCache,
): Promise<PreparedHtml> => {
  const byId = new Map(pages.map((item) => [item.id, item]))
  const pathOf = (item: KnowledgePageRecord): string => {
    const names = [item.title]
    let parent = item.parentPageId ? byId.get(item.parentPageId) : undefined
    const seen = new Set([item.id])
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id)
      names.unshift(parent.title)
      parent = parent.parentPageId ? byId.get(parent.parentPageId) : undefined
    }
    return names.map(encodeURIComponent).join('/')
  }
  const files = new Map(pages.filter((item) => item.kind === 'file').map((item) => [
    new URL(pathOf(item), `${VIRTUAL_ORIGIN}/`).pathname,
    item,
  ]))
  const { originals, pending } = cache
  const root = new URL(pathOf(page), `${VIRTUAL_ORIGIN}/`)
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)

  const resolve = (raw: string, base: URL): URL | null => {
    try {
      const url = new URL(raw, base)
      return url.origin === VIRTUAL_ORIGIN ? url : null
    } catch { return null }
  }
  const asset = async (raw: string, base: URL, ancestors = new Set<string>()): Promise<string | null> => {
    const target = resolve(raw, base)
    if (!target) return null
    const file = files.get(target.pathname)
    const version = file?.latestVersion
    if (!file || !version?.attachmentId) return null
    const path = versionDownloadPath(file.id, version.id, version.draftRevision)
    const key = path
    if (ancestors.has(key)) return null
    if (pending.has(key)) return pending.get(key)!
    if (pending.size >= MAX_ASSETS) return null
    const task = (async () => {
      const response = await fetch(
        `${getBaseUrl()}${path}`,
        { headers },
      )
      if (!response.ok) return null
      const blob = await response.blob()
      if (blob.size > MAX_FILE_BYTES) return null
      let output = blob
      if (/\.css$/i.test(file.title)) {
        const css = await rewriteCss(await blob.text(), target, new Set([...ancestors, key]))
        output = new Blob([css], { type: 'text/css' })
      }
      return cache.keep(output, raw)
    })().catch(() => null)
    pending.set(key, task)
    // A file that could not be read is asked for again by the next preview.
    void task.then((url) => { if (url === null && pending.get(key) === task) pending.delete(key) })
    return task
  }
  const rewriteCss = async (css: string, base: URL, ancestors = new Set<string>()): Promise<string> => {
    const matches = [...css.matchAll(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)|@import\s+(['"])(.*?)\4/g)]
    for (const match of matches) {
      const raw = (match[2] ?? match[3] ?? match[5])?.trim()
      if (!raw) continue
      const url = await asset(raw, base, ancestors)
      if (url) css = css.replace(match[0], match[0].replace(raw, url))
    }
    return css
  }

  const doc = new DOMParser().parseFromString(source, 'text/html')
  // Keep active markup out of the visual editor. Opaque placeholders let a
  // visual text edit round-trip the original scripts and event attributes.
  const marker = `data-nessie-original-${crypto.randomUUID()}`
  const removed = new Map<string, Element>()
  const attributes = new Map<string, Attr[]>()
  doc.querySelectorAll('script, iframe, frame, object, embed, form, base, meta[http-equiv]').forEach(node => {
    if (!doc.contains(node)) return
    const key = `${marker}-${removed.size}`
    removed.set(key, node)
    node.replaceWith(doc.createComment(key))
  })
  const linked: Promise<void>[] = []
  doc.querySelectorAll('*').forEach((node) => {
    const stripped = [...node.attributes].filter(attribute =>
      attribute.name.startsWith('on') || /^(javascript|vbscript):/i.test(attribute.value.trim()))
    if (stripped.length) {
      const key = String(attributes.size)
      attributes.set(key, stripped)
      node.setAttribute(marker, key)
      for (const attribute of stripped) node.removeAttributeNode(attribute)
    }
    const style = node.getAttribute('style')
    if (style) linked.push(rewriteCss(style, root).then((value) => { node.setAttribute('style', value) }))
    for (const name of ['src', 'href', 'poster']) {
      const raw = node.getAttribute(name)
      if (!raw || raw.startsWith('#') || raw.startsWith('data:')) continue
      const isLink = node.tagName === 'A' && name === 'href'
      if (isLink) {
        // Links stay inert unless they point to a file in this same space.
        node.removeAttribute('href')
      } else node.removeAttribute(name)
      linked.push(asset(raw, root).then((url) => {
        if (url) node.setAttribute(name, url)
      }))
    }
    const srcset = node.getAttribute('srcset')
    if (srcset && !srcset.includes('data:')) {
      node.removeAttribute('srcset')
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
  const policy = "default-src 'none'; img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src 'unsafe-inline' blob:; script-src 'none'; base-uri 'none'; form-action 'none'"
  const meta = doc.createElement('meta')
  meta.setAttribute('http-equiv', 'Content-Security-Policy')
  meta.setAttribute('content', policy)
  doc.head.prepend(meta)
  return {
    source,
    html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`,
    restore: (html) => {
      let restored = html
      for (const [url, raw] of originals) restored = restored.replaceAll(url, raw)
      // Template contents stay inert while reconstructing the saved source.
      const template = document.createElement('template')
      template.innerHTML = restored
      for (const node of template.content.querySelectorAll(`[${marker}]`)) {
        const key = node.getAttribute(marker)!
        node.removeAttribute(marker)
        for (const attr of attributes.get(key) ?? []) node.setAttributeNode(attr.cloneNode() as Attr)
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
