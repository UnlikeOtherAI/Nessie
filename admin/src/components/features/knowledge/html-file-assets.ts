import {
  hostedFontSlug, NEWSLETTER_HOSTED_FONT_FAMILIES, newsletterStockPath, parseNewsletterStockId,
} from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { getBaseUrl } from '../../../lib/api-client'

const VIRTUAL_ORIGIN = 'https://nessie-document.invalid'
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_ASSETS = 64

/**
 * The files one viewer has already fetched for its previews. A live preview
 * prepares the same document again after every edit, and each of its
 * stylesheets and pictures is fetched once, not once per edit.
 */
export type HtmlAssetCache = {
  /** Keeps a fetched file as an address the page can use. Null once the viewer has gone. */
  keep: (file: Blob, raw: string) => Promise<string | null> | string | null
  /** Names what was taken out of the page. One name for the viewer's life, so an unchanged element stays equal. */
  marker: string
  /** The name of these attributes as they were written, the same for every element written the same way. */
  written: { get: (name: string) => readonly Attr[]; keep: (attributes: readonly Attr[]) => string }
  /** What could not be read. A page that is still being written does not ask for it again with every word. */
  failed: Set<string>
  /** Object URL to the link text it replaced, for restoring a saved document. */
  originals: Map<string, string>
  pending: Map<string, Promise<string | null>>
  release: () => void
  /** What each finished fetch came to, for a page that is drawn without waiting. */
  settled: WeakMap<Promise<string | null>, string | null>
}

export const createHtmlAssetCache = (): HtmlAssetCache => {
  const urls: string[] = []
  const originals = new Map<string, string>()
  const names = new Map<string, string>()
  const attributes = new Map<string, readonly Attr[]>()
  let released = false
  return {
    failed: new Set(),
    keep: (file, raw) => {
      if (released) return null
      const url = URL.createObjectURL(file)
      urls.push(url)
      originals.set(url, raw)
      return url
    },
    marker: `data-nessie-original-${crypto.randomUUID()}`,
    originals,
    pending: new Map(),
    release: () => {
      released = true
      for (const url of urls.splice(0)) URL.revokeObjectURL(url)
    },
    settled: new WeakMap(),
    written: {
      get: (name) => attributes.get(name) ?? [],
      keep: (list) => {
        const text = JSON.stringify(list.map(({ name, value }) => [name, value]))
        const name = names.get(text) ?? String(names.size)
        names.set(text, name)
        attributes.set(name, list)
        return name
      },
    },
  }
}

const asDataUrl = (file: Blob): Promise<string | null> => new Promise((resolve) => {
  const reader = new FileReader()
  reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
  reader.onerror = () => resolve(null)
  reader.readAsDataURL(file)
})

/** For the frame that runs scripts: it has an origin of its own and cannot read an object URL. */
export const createInlineAssetCache = (): HtmlAssetCache => ({
  ...createHtmlAssetCache(), keep: asDataUrl, release: () => undefined,
})

/** One of Nessie's stock pictures, whatever public address of Nessie the page names it by. */
const stockPicturePath = (raw: string): string | null => {
  const url = URL.canParse(raw, VIRTUAL_ORIGIN) ? new URL(raw, VIRTUAL_ORIGIN) : null
  const id = url ? /^\/newsletter-stock\/([a-z]+\/[a-z]+-\d)\.jpg$/.exec(url.pathname)?.[1] : undefined
  const known = id ? parseNewsletterStockId(id) : null
  return known ? newsletterStockPath(`${known.industry}/${known.slot}`) : null
}

const HOSTED_FONTS = new Set(NEWSLETTER_HOSTED_FONT_FAMILIES.map(hostedFontSlug))

/** One of the font families Nessie hosts, or a file its stylesheet names, whatever address the page has for it. */
const hostedFontPath = (raw: string, base: URL): string | null => {
  const path = URL.canParse(raw, base.href) ? new URL(raw, base).pathname : ''
  const family = /^\/newsletter-fonts\/([a-z0-9-]+)(?:\.css|\/[a-z0-9-]+\.woff2)$/.exec(path)?.[1]
  return family && HOSTED_FONTS.has(family) ? path : null
}

/** Holds a picture's place in a page that is drawn before the picture has arrived. */
const PLACEHOLDER = 'data:image/svg+xml,'
  + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3 2"><path fill="#8883" d="M0 0h3v2H0z"/></svg>')
const isPicture = (raw: string): boolean => /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i.test(raw)

/** The files beside a page, wherever they are kept. */
export type PageFiles = {
  /** The file `raw` names from `base`, or null when it leads anywhere else. `key` tells one file from another. */
  find: (raw: string, base: URL) => { key: string; load: () => Promise<Response>; url: URL } | null
  /** Where the page itself stands among its files. */
  root: URL
}

export type HtmlAssetReader = {
  /** An address the preview can load `raw` from, or null when it is not a file beside the page. */
  asset: (raw: string, base: URL) => Promise<string | null>
  rewriteCss: (css: string, base: URL) => Promise<string>
  root: URL
  /** The words of a stylesheet or script beside the page, for a frame that can load neither. */
  text: (raw: string, base: URL) => Promise<string | null>
}

/** The files of the page's own space, by the folders they stand in. */
const directoryOf = (page: KnowledgePageRecord, pages: KnowledgePageRecord[]) => {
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
  return {
    find: (raw: string, base: URL): { file: KnowledgePageRecord; url: URL } | null => {
      const url = URL.canParse(raw, base.href) ? new URL(raw, base) : null
      const file = url?.origin === VIRTUAL_ORIGIN ? files.get(url.pathname) : undefined
      return url && file ? { file, url } : null
    },
    root: new URL(pathOf(page), `${VIRTUAL_ORIGIN}/`),
  }
}

/** The file a link on the page leads to, or null when it leads somewhere else. */
export const fileLinkedFrom = (
  page: KnowledgePageRecord, pages: KnowledgePageRecord[], raw: string,
): KnowledgePageRecord | null => {
  const { find, root } = directoryOf(page, pages)
  return find(raw, root)?.file ?? null
}

// The browser cannot send the bearer token for an iframe's relative requests.
// Resolve only file nodes in this space, then replace their links with the
// fetched files. Every fetch still passes the normal page/version access check.
export const teamPageFiles = (
  page: KnowledgePageRecord, pages: KnowledgePageRecord[], token: string | null,
): PageFiles => {
  const { find, root } = directoryOf(page, pages)
  const headers = new Headers()
  if (token) headers.set('authorization', `Bearer ${token}`)
  return {
    find: (raw, base) => {
      const linked = find(raw, base)
      const version = linked?.file.latestVersion
      if (!linked || !version?.attachmentId) return null
      const key = versionDownloadPath(linked.file.id, version.id, version.draftRevision)
      return { key, load: () => fetch(`${getBaseUrl()}${key}`, { headers }), url: linked.url }
    },
    root,
  }
}

/** The files of a page that anybody can open by its link. Only what the page itself names is there. */
export const sharedPageFiles = (load: (address: string) => Promise<Response>): PageFiles => {
  const root = new URL('/page.html', VIRTUAL_ORIGIN)
  return {
    find: (raw, base) => {
      const url = base.href === root.href && URL.canParse(raw, root.href) ? new URL(raw, root) : null
      return url?.origin === VIRTUAL_ORIGIN && url.pathname !== root.pathname && !raw.startsWith('/')
        ? { key: url.pathname, load: () => load(raw), url } : null
    },
    root,
  }
}

// With `late`, nothing is waited for: a file still on its way is reported there.
export const createHtmlAssetReader = (
  { find, root }: PageFiles,
  cache: HtmlAssetCache,
  late?: (task: Promise<string | null>) => void,
): HtmlAssetReader => {
  const { pending } = cache

  /**
   * Fetches a file once for the viewer's life. One that could not be read is asked for again by the next
   * preview, unless that is only the next words of a page being written.
   */
  const once = (key: string, load: () => Promise<string | null>): Promise<string | null> => {
    const known = pending.get(key)
    if (known) return known
    if (late && cache.failed.has(key)) return Promise.resolve(null)
    if (pending.size >= MAX_ASSETS) return Promise.resolve(null)
    const task = load().catch(() => null)
    pending.set(key, task)
    void task.then((url) => {
      cache.settled.set(task, url)
      if (url !== null || pending.get(key) !== task) return
      cache.failed.add(key)
      pending.delete(key)
    })
    return task
  }
  const bytes = async (load: () => Promise<Response>): Promise<Blob | null> => {
    const response = await load()
    const blob = response.ok ? await response.blob() : null
    return blob && blob.size <= MAX_FILE_BYTES ? blob : null
  }
  const read = (raw: string, base: URL, ancestors: readonly string[] = [], words = false): Promise<string | null> => {
    // Nessie's own pictures and fonts come from the app itself, so a page shows them wherever it is opened.
    const hosted = stockPicturePath(raw) ?? hostedFontPath(raw, base)
    const file = hosted ? { key: hosted, load: () => fetch(hosted), url: new URL(hosted, VIRTUAL_ORIGIN) }
      : find(raw, base)
    if (!file || ancestors.includes(file.key)) return Promise.resolve(null)
    return once(words ? `text ${file.key}` : file.key, async () => {
      const blob = await bytes(file.load)
      if (!blob) return null
      if (!/\.css$/i.test(file.url.pathname)) return words ? blob.text() : cache.keep(blob, raw)
      const css = await rewrite(await blob.text(), file.url,
        (nested, nestedBase) => read(nested, nestedBase, [...ancestors, file.key]))
      return words ? css : cache.keep(new Blob([css], { type: 'text/css' }), raw)
    })
  }
  const rewrite = async (css: string, base: URL, link: HtmlAssetReader['asset']): Promise<string> => {
    const links = [...css.matchAll(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)|@import\s+(['"])(.*?)\4/g)]
      .flatMap((match) => {
        const raw = (match[2] ?? match[3] ?? match[5])?.trim()
        return raw ? [{ raw, whole: match[0] }] : []
      })
    const urls = await Promise.all(links.map(({ raw }) => link(raw, base)))
    for (const [index, { raw, whole }] of links.entries()) {
      const url = urls[index]
      if (url) css = css.replace(whole, whole.replace(raw, url))
    }
    return css
  }
  const waiting = (task: Promise<string | null>): boolean =>
    !cache.settled.has(task) && [...pending.values()].includes(task)
  const asset = (raw: string, base: URL): Promise<string | null> => {
    const task = read(raw, base)
    if (!late || !waiting(task)) return task
    late(task)
    return Promise.resolve(isPicture(raw) ? PLACEHOLDER : null)
  }
  return {
    asset, root,
    rewriteCss: (css, base) => rewrite(css, base, asset),
    text: (raw, base) => read(raw, base, [], true),
  }
}

/**
 * A page inside a page has no address of its own, so its links would take the
 * frame away from it, and so would a form it sends. A link to a part of the
 * page goes there; any other is handed to the frame around it, which decides
 * (`html-prototype-preview.html`). A form the page does not handle by itself
 * only reports that it was filled in. `ownBack`: Back goes through the parts
 * that were opened, as on a page by itself. Otherwise it belongs to the app
 * around the page, and a link leaves no step behind.
 */
const pageLinks = (ownBack: boolean): string => `addEventListener('click', event => {
  const link = event.target instanceof Element && event.target.closest('a[href], area[href]')
  if (!link || event.defaultPrevented) return
  const href = link.getAttribute('href').trim()
  if (/^javascript:/i.test(href)) return
  event.preventDefault()
  if (!href.startsWith('#')) return parent.postMessage({ link: href }, '*')
  if (location.hash !== href) ${ownBack ? 'location.hash = href' : "location.replace(location.href.split('#')[0] + href)"}
  if (href === '#') scrollTo(0, 0)
  else document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView()
})
addEventListener('submit', event => {
  if (event.defaultPrevented) return
  event.preventDefault()
  parent.postMessage({ form: true }, '*')
})`

/**
 * The page with its scripts, for the frame that runs them alone: its pictures
 * are written into it, since that frame can ask nobody for them.
 */
export const inlineHtmlAssets = async (
  source: string, reader: HtmlAssetReader, ownBack = false,
): Promise<string> => {
  const doc = new DOMParser().parseFromString(source, 'text/html')
  const swap = async (node: Element, name: string) => {
    const raw = node.getAttribute(name)
    const url = raw && !raw.startsWith('data:') ? await reader.asset(raw, reader.root) : null
    if (url) node.setAttribute(name, url)
  }
  /** The frame loads nothing, so a stylesheet or script beside the page goes into it as it is written there. */
  const inside = async (node: Element, address: string, name: 'script' | 'style') => {
    const text = await reader.text(node.getAttribute(address)!, reader.root)
    if (text === null) return
    const own = doc.createElement(name)
    for (const { name: key, value } of node.attributes) if (key === 'media' || key === 'type') own.setAttribute(key, value)
    own.textContent = text.replace(/<(?=\/(?:script|style)|!--)/gi, name === 'script' ? '\\x3c' : '\\3c ')
    node.replaceWith(own)
  }
  // A script that waits for the page runs at its end, and they keep the order the page names them in.
  for (const node of [...doc.querySelectorAll('script[src][defer]')]) doc.body.append(node)
  for (const node of doc.querySelectorAll('[srcset]')) {
    // One picture is enough, and only the one named by `src` is written into the page.
    if (node.localName === 'source') node.remove()
    else node.removeAttribute('srcset')
  }
  await Promise.all([
    ...[...doc.querySelectorAll('link[rel~="stylesheet" i][href]')].map((node) => inside(node, 'href', 'style')),
    ...[...doc.querySelectorAll('script[src]')].map((node) => inside(node, 'src', 'script')),
    ...[...doc.querySelectorAll('img[src], source[src], video[src], audio[src]')].map((node) => swap(node, 'src')),
    ...[...doc.querySelectorAll('video[poster]')].map((node) => swap(node, 'poster')),
    ...[...doc.querySelectorAll('[style*="url("]')].map(async (node) => {
      node.setAttribute('style', await reader.rewriteCss(node.getAttribute('style')!, reader.root))
    }),
    ...[...doc.querySelectorAll('style')].map(async (node) => {
      node.textContent = await reader.rewriteCss(node.textContent ?? '', reader.root)
    }),
  ])
  const links = doc.createElement('script')
  links.textContent = pageLinks(ownBack)
  doc.body.append(links)
  return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`
}
