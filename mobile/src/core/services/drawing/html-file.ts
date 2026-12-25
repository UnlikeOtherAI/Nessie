import type { DrawnDocument } from '@nessie/mobile-ui'
import type { Meaning, Picture } from './boxes'
import { Cascade } from './cascade'
import { draw } from './draw'
import { readHtml, type HtmlDocument, type HtmlElement } from './html'
import { SpaceFiles, type SpaceFile } from './html-files'
import { writtenPicture } from './pictures'

export type HtmlRequest = {
  source: string
  /** The page of the file itself, and everything in its space by name: a file may use the ones beside it. */
  id: string
  files: SpaceFile[]
  /** The room there is, and how much larger than usual the reader has their letters. */
  width: number
  height: number
  scale: number
}

export type HtmlView = {
  /** Files whose words are needed before there is anything to draw. */
  wants: string[]
  document?: DrawnDocument
  /** False when the page is longer than what is drawn. */
  complete?: boolean
  /** Nothing stands on the page yet, and nothing in it says that a script would draw it. */
  blank?: true
}

/** What a tap did: another view of the page, a place on it to go to, or a page of the space to open. */
export type HtmlTurn = { document?: DrawnDocument; reach?: string; page?: string }

/** Names a file of the space where a style or an element names a picture. The phone reads it by this name. */
export const FILE = 'nessie-file:'

/** One of Nessie's own pictures (`food/hero-2`), which the Web Designer places. The phone reads it from its own server. */
const HOSTED = 'nessie-stock:'
const HOSTED_ADDRESS = /^https?:\/\/[^/]+\/newsletter-stock\/([a-z]+\/[a-z]+-\d+)\.jpg$/

/** The most files one page may use. */
const MOST = 64

/** Active markup, and what only makes sense with it. A form is drawn, and nothing in it can be filled in or sent. */
const LEFT_OUT = new Set(['script', 'iframe', 'frame', 'object', 'embed', 'base'])

const IMPORT = /@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s"');]+))\s*\)?([^;]*);?/gi
const ADDRESS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi

const isWritten = (address: string): boolean => /^\s*data:/i.test(address)

const inMedia = (css: string, media: string | undefined): string => {
  const words = media?.trim() ?? ''
  return !words || /^(?:layer|supports)\b/i.test(words) ? css : `@media ${words}{${css}}`
}

/** An HTML file as a page to read. Its scripts never run, and it only uses what is in its own space. */
export class HtmlPage {
  private readonly texts = new Map<string, string | null>()
  private readonly wants = new Set<string>()
  private request: HtmlRequest | null = null
  private files = new SpaceFiles([])
  private document: HtmlDocument | null = null
  /** What the links of the page were written to, before those that lead nowhere lost their address. */
  private links = new Map<HtmlElement, string>()
  /** The boxes that links on the page lead to, by name. */
  private places = new Map<string, HtmlElement>()
  /** The elements themselves, by the same names: a page may show the one its address leads to. */
  private targets = new Map<string, HtmlElement>()
  private reached = new Set<HtmlElement>()
  private cascade: { css: string; made: Cascade } | null = null

  open(request: HtmlRequest): HtmlView {
    const before = this.request
    const sized = (['width', 'height', 'scale'] as const).some(side => before && before[side] !== request[side])
    if (sized) this.cascade = null
    this.request = request
    this.files = new SpaceFiles(request.files)
    // What is folded open stays so while only the room or the letters change.
    if (!this.document || before?.source !== request.source) this.document = this.cleaned(readHtml(request.source))
    this.connect(this.document)
    return this.view()
  }

  /** The words of files that were wanted; null for one that could not be read. */
  give(texts: Record<string, string | null>): HtmlView {
    for (const [id, text] of Object.entries(texts)) this.texts.set(this.files.key(id), text)
    return this.view()
  }

  act(action: string): HtmlTurn | null {
    if (action.startsWith('at:')) return this.goTo(action.slice(3))
    if (action.startsWith('page:')) return { page: action.slice(5) }
    const fold = this.document?.root.first(element => `fold:${element.key}` === action)?.parent
    if (!fold) return null
    if (fold.has('open')) fold.attributes.delete('open')
    else fold.attributes.set('open', '')
    const { document } = this.view()
    return document ? { document } : null
  }

  /** A page may hold several, and show the one that a link led to. */
  private goTo(name: string): HtmlTurn | null {
    const place = this.places.get(name)
    if (!place) return null
    const turn = { reach: `at:${place.key}` }
    if (!this.cascade?.css.includes(':target')) return turn
    for (const element of this.targets.values()) element.isTarget = false
    const target = this.targets.get(name)
    if (target) target.isTarget = true
    const { document } = this.view()
    return document ? { ...turn, document } : turn
  }

  private view(): HtmlView {
    const { document, request } = this
    if (!document || !request) return { wants: [] }
    this.wants.clear()
    const css = this.styles(document)
    if (this.wants.size > 0) return { wants: [...this.wants] }
    if (this.cascade?.css !== css) {
      this.cascade = { css, made: new Cascade([css], { width: request.width, height: request.height }, request.scale) }
    }
    const drawn = draw({
      document, cascade: this.cascade!.made,
      hooks: { fixed: 'ends', meaning: element => this.meaning(element), picture: address => this.picture(address) },
    })
    if (this.wants.size > 0) return { wants: [...this.wants] }
    const blank = isBlank(document.body) && !/<script\b/i.test(request.source)
    return { wants: [], document: drawn, complete: document.complete, ...(blank ? { blank } : {}) }
  }

  // Files

  private get folder(): string[] { return this.files.folderOf(this.request?.id ?? '') }

  /** The words of a file, undefined while they are not here yet. */
  private textOf(file: SpaceFile): string | null | undefined {
    const known = this.texts.get(this.files.key(file.id))
    if (known !== undefined) return known
    if (this.texts.size + this.wants.size >= MOST) return null
    this.wants.add(file.id)
    return undefined
  }

  private picture(address: string): Picture | null {
    if (isWritten(address)) return writtenPicture(address)
    const hosted = HOSTED_ADDRESS.exec(address.trim())?.[1]
    if (hosted) return { key: HOSTED + hosted }
    const file = address.startsWith(FILE) ? this.files.byId(address.slice(FILE.length))
      : this.files.at(address, this.folder)
    if (!file) return null
    if (!/\.svg$/i.test(file.title)) return { key: FILE + file.id }
    const svg = this.textOf(file)
    return svg ? { svg } : null
  }

  // Styles

  private styles(document: HtmlDocument): string {
    const sheets: string[] = []
    document.root.walk(element => {
      if (element.tag === 'style') sheets.push(inMedia(this.sheet(element.text, this.folder, []), element.get('media')))
      else if (element.tag === 'link' && /(?:^|\s)stylesheet(?:\s|$)/i.test(element.get('rel') ?? '') && !element.has('disabled')) {
        sheets.push(inMedia(this.linked(element.get('href') ?? '', this.folder, []), element.get('media')))
      }
    })
    return sheets.join('\n')
  }

  private linked(address: string, folder: string[], around: string[]): string {
    const file = this.files.at(address, folder)
    if (!file || around.includes(file.id)) return ''
    const text = this.textOf(file)
    return text ? this.sheet(text, this.files.folderOf(file.id), [...around, file.id]) : ''
  }

  /** A stylesheet with those it imports in it, and the pictures it names as files of the space. */
  private sheet(source: string, folder: string[], around: string[]): string {
    const imported: string[] = []
    const css = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
      .replace(IMPORT, (_, one?: string, two?: string, three?: string, media?: string) => {
        imported.push(inMedia(this.linked(one ?? two ?? three ?? '', folder, around), media))
        return ''
      })
      .replace(ADDRESS, (whole: string, one?: string, two?: string, three?: string) => {
        const address = one ?? two ?? three ?? ''
        if (isWritten(address) || HOSTED_ADDRESS.test(address)) return whole
        const file = this.files.at(address, folder)
        return file ? `url("${FILE}${file.id}")` : 'none'
      })
    return [...imported, css].join('\n')
  }

  // Elements

  private cleaned(document: HtmlDocument): HtmlDocument {
    this.links = new Map()
    document.root.walk(element => {
      element.children = element.children.filter(child => child.kind === 'text' || !LEFT_OUT.has(child.tag))
      const candidates = element.get('srcset')
      if (element.tag === 'img' && !element.has('src') && candidates) {
        element.attributes.set('src', candidates.trim().split(/[\s,]/)[0] ?? '')
      }
      const address = element.tag === 'a' ? element.get('href') : undefined
      if (address !== undefined) this.links.set(element, address.trim())
    })
    return document
  }

  /** Where a link leads: a place on this page or a file of this space. Any other link is plain words, as on the web. */
  private leads(element: HtmlElement): string | undefined {
    const address = this.links.get(element)
    if (address === undefined) return undefined
    if (address.startsWith('#')) return `at:${decoded(address.slice(1))}`
    const file = this.files.at(address, this.folder)
    return file && `page:${file.id}`
  }

  private meaning(element: HtmlElement): Meaning | undefined {
    const found: Meaning = {}
    if (this.reached.has(element)) found.id = `at:${element.key}`
    const leads = this.leads(element)
    if (leads) Object.assign(found, { action: leads, role: 'link' })
    else if (element.tag === 'summary' && element.parent?.tag === 'details') {
      Object.assign(found, { action: `fold:${element.key}`, role: 'button' })
    }
    return found.id !== undefined || found.action ? found : undefined
  }

  /** Finds what the links lead to. One that leads nowhere loses its address, and with it its looks. */
  private connect(document: HtmlDocument): void {
    this.places = new Map([['', document.body]])
    this.targets = new Map()
    for (const [link, address] of this.links) {
      const leads = this.leads(link)
      if (leads) link.attributes.set('href', address)
      else link.attributes.delete('href')
      const name = leads?.startsWith('at:') ? leads.slice(3) : ''
      if (!name || this.places.has(name)) continue
      const target = document.root.first(item => item.get('id') === name || (item.tag === 'a' && item.get('name') === name))
      if (target) {
        this.places.set(name, boxed(target))
        this.targets.set(name, target)
      } else if (name.toLowerCase() === 'top') this.places.set(name, document.body)
    }
    this.reached = new Set(this.places.values())
  }
}

const isBlank = (body: HtmlElement): boolean =>
  body.children.every(child => child.kind === 'text' ? !child.text.trim() : child.tag === 'style')

const INLINE = new Set(['a', 'abbr', 'b', 'cite', 'code', 'em', 'i', 'small', 'span', 'strong', 'sub', 'sup', 'u'])

/** An element that is only words has no box: the one after an empty one, or the one around it, stands in. */
const boxed = (element: HtmlElement): HtmlElement => {
  const { parent } = element
  if (!INLINE.has(element.tag) || !parent) return element
  if (element.text.trim() === '') {
    const beside = parent.elements[parent.elements.indexOf(element) + 1]
    if (beside && !INLINE.has(beside.tag)) return beside
  }
  return boxed(parent)
}

const decoded = (words: string): string => {
  try { return decodeURIComponent(words) } catch { return words }
}
