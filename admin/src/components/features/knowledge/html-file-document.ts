import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { getBaseUrl } from '../../../lib/api-client'

const VIRTUAL_ORIGIN = 'https://nessie-document.invalid'
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_ASSETS = 64

export type PreparedHtml = {
  html: string
  release: () => void
  restore: (html: string) => string
}

// The browser cannot send the bearer token for an iframe's relative requests.
// Resolve only file nodes in this space, then replace their links with fetched
// object URLs. Every fetch still passes the normal page/version access check.
export const prepareHtmlFile = async (
  source: string,
  page: KnowledgePageRecord,
  pages: KnowledgePageRecord[],
  token: string | null,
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
  const urls: string[] = []
  const originals = new Map<string, string>()
  const pending = new Map<string, Promise<string | null>>()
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
    if (!file?.latestVersion?.attachmentId) return null
    const key = `${file.id}:${file.latestVersion.id}`
    if (ancestors.has(key)) return null
    if (pending.has(key)) return pending.get(key)!
    if (pending.size >= MAX_ASSETS) return null
    const task = (async () => {
      const response = await fetch(
        `${getBaseUrl()}${versionDownloadPath(file.id, file.latestVersion!.id)}`,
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
      const objectUrl = URL.createObjectURL(output)
      urls.push(objectUrl)
      originals.set(objectUrl, raw)
      return objectUrl
    })().catch(() => null)
    pending.set(key, task)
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

  try {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    // Untrusted files are never allowed to execute their own code or navigate
    // an ancestor. The frame also has an opaque origin and a restrictive CSP.
    doc.querySelectorAll('script, iframe, frame, object, embed, form, base, meta[http-equiv]').forEach((node) => node.remove())
    const linked: Promise<void>[] = []
    doc.querySelectorAll('*').forEach((node) => {
      for (const attribute of [...node.attributes]) {
        if (attribute.name.startsWith('on') || /^(javascript|vbscript):/i.test(attribute.value.trim())) {
          node.removeAttribute(attribute.name)
        }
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
      html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`,
      release: () => urls.forEach((url) => URL.revokeObjectURL(url)),
      restore: (html) => {
        let restored = html
        for (const [url, raw] of originals) restored = restored.replaceAll(url, raw)
        return restored
      },
    }
  } catch (error) {
    urls.forEach((url) => URL.revokeObjectURL(url))
    throw error
  }
}
