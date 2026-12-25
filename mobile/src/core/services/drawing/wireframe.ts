import { componentPreview } from '../../../../../admin/src/components/features/knowledge/wireframe/component-preview'
import {
  renderWireframePackage, wireframePageContext, type RenderedWireframe,
} from '../../../../../admin/src/components/features/knowledge/wireframe/package-render'
import { wireframePages } from '../../../../../admin/src/components/features/knowledge/wireframe/wireframe-pages'
import { drawWireframeDraft, isWireframePage, type WireframeDraft } from '../../../../../admin/src/components/features/knowledge/wireframe/draft-render'
import type { DrawnDocument } from '@nessie/mobile-ui'
import { parseDocumentPackage, type DocumentPackage } from '@nessie/schemas/document-package'
import { Cascade } from './cascade'
import { readHtml, type HtmlDocument } from './html'
import { copyOf, type State } from './wireframe-state'
import { WireframeRuntime, type Outcome } from './wireframe-runtime'

/** One page of a package, or the reason there is none to draw. */
export type WireframeView = {
  mode: 'card' | 'line'
  pages: { path: string; name: string }[]
  path?: string
  name?: string
  document?: DrawnDocument
  /** The words of a file that is no page. */
  source?: string
  /** The page cannot be drawn: its files hold something the engine does not take. */
  invalid?: boolean
}

export type WireframeTurn = {
  document: DrawnDocument
  notices: Outcome['notices']
  ask?: Outcome['ask']
  later?: number
  /** A page of this package that opens now, or the route of another package beside it. */
  page?: string
  sibling?: string
}

/** A file of the package as somebody is writing it, ahead of its save. */
export type DraftFile = { path: string; text: string }

/** Where a file was last written: after what it now holds that it did not hold before. */
const lastWritten = (before: string, now: string): number => {
  const room = Math.min(before.length, now.length)
  let same = 0
  while (same < room && before[before.length - 1 - same] === now[now.length - 1 - same]) same += 1
  return now.length - same
}

/** What a page may hold but never needs: nothing in it is run or fetched. */
const LEFT_OUT = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link'])

const cleaned = (document: HtmlDocument): HtmlDocument => {
  document.root.walk(element => {
    element.children = element.children.filter(child => child.kind === 'text' || !LEFT_OUT.has(child.tag))
    // The icon font is not here; without its class the engine's own stylesheet draws a lettered box instead.
    if (element.hasClass('wf-icon-glyph')) {
      for (const name of element.classes) if (/^fa[a-z]?(?:-|$)/.test(name)) element.setClass(name, false)
    }
  })
  return document
}

const WINDOW = { width: 1280, height: 900 }

/** The page says how large its device is on the one element that holds it. */
const windowOf = (document: HtmlDocument): { width: number; height: number } => {
  const style = document.root.first(element => element.hasClass('wf-page'))?.get('style') ?? ''
  const read = (name: string): number | undefined =>
    Number(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\d.]+)px`).exec(style)?.[1]) || undefined
  return { width: read('width') ?? WINDOW.width, height: read('min-height') ?? WINDOW.height }
}

/**
 * A wireframe package while somebody has it open. What the package as a whole remembers lasts from page to page; a
 * page itself starts anew each time it opens, as in the web preview.
 */
export class WireframePlayer {
  private body = ''
  private siblings: string[] = []
  private project: RenderedWireframe | null = null
  private pages: WireframeView['pages'] = []
  private app: State | null = null
  private runtime: WireframeRuntime | null = null
  private cascade: { css: string; width: number; height: number; made: Cascade } | null = null
  /** A change that is being written: what it started from, how far it is, the files last drawn of it, and its page. */
  private draft: { saved: DocumentPackage; now: WireframeDraft; drawn?: DocumentPackage['files']; on?: string } | null = null

  constructor(private readonly close: string, private readonly now: () => number = Date.now) {}

  /** Reads the package and shows one of its files; without a path, the page it starts with. */
  open(body: string, siblings: string[], path?: string): WireframeView {
    this.draft = null
    if (this.body !== body || this.siblings.join('\n') !== siblings.join('\n') || !this.project) {
      this.project = null
      this.runtime = null
      try {
        this.project = renderWireframePackage(body, siblings)
        this.pages = wireframePages(this.project.content.files)
      } catch {
        return { mode: 'card', pages: [], invalid: true }
      }
      this.body = body
      this.siblings = siblings
    }
    return this.show(path)
  }

  /**
   * The package with the files a change has written so far. A page that begins to be written opens; whoever goes to
   * another one meanwhile stays there. Null while nothing of it can be drawn yet: what is on screen stays.
   */
  follow(body: string, siblings: string[], files: DraftFile[], path?: string): WireframeView | null {
    let draft = this.draft
    if (!draft) {
      try {
        draft = { saved: parseDocumentPackage(body), now: { files: new Map(), at: null, saved: false } }
      } catch {
        return null
      }
    }
    const before = (file: DraftFile): string => draft.now.files.get(file.path) ?? draft.saved.files[file.path] ?? ''
    const last = files.filter(file => before(file) !== file.text).at(-1)
    const at = last ? { path: last.path, offset: lastWritten(before(last), last.text) } : draft.now.at
    this.draft = { ...draft, now: { files: new Map(files.map(file => [file.path, file.text])), at, saved: false } }
    const project = drawWireframeDraft(draft.saved, this.draft.now, siblings, draft.drawn)
    if (!project) return null
    this.draft.drawn = project.content.files
    this.project = project
    this.pages = wireframePages(project.content.files)
    // These are not the saved files: opening those reads them again.
    this.body = ''
    if (!at || !isWireframePage(at.path) || at.path === draft.on) return this.show(path)
    this.draft.on = at.path
    return this.show(at.path)
  }

  show(asked?: string): WireframeView {
    const project = this.project
    if (!project) return { mode: 'card', pages: [], invalid: true }
    const { files, settings } = project.content
    const first = project.defaultPage === undefined ? undefined : project.paths.get(project.defaultPage)
    const path = asked !== undefined && files[asked] !== undefined ? asked : first
    const view: WireframeView = { mode: settings.mode, pages: this.pages }
    if (path === undefined) return { ...view, invalid: true }
    view.path = path
    view.name = this.pages.find(page => page.path === path)?.name ?? path.slice('content/'.length)
    this.runtime = null
    try {
      const page = [...project.paths].find(([, file]) => file === path)?.[0]
      const shown = page === undefined ? componentPreview(project, path) : { project, pageId: page }
      if (!shown) return { ...view, source: files[path] }
      this.runtime = this.start(shown.project, shown.pageId)
      return { ...view, document: this.runtime.draw() }
    } catch {
      return { ...view, invalid: true }
    }
  }

  act(action: string): WireframeTurn | null { return this.turn(runtime => runtime.act(action)) }

  answer(key: string, value: string): WireframeTurn | null { return this.turn(runtime => runtime.answer(key, value)) }

  private turn(take: (runtime: WireframeRuntime) => Outcome): WireframeTurn | null {
    const { runtime, project } = this
    if (!runtime || !project) return null
    const { route, ...outcome } = take(runtime)
    const page = route === undefined ? undefined : project.routePages.get(route)
    const path = page === undefined ? undefined : project.paths.get(page)
    return {
      ...outcome, document: runtime.draw(),
      ...(path !== undefined ? { page: path } : route !== undefined ? { sibling: route } : {}),
    }
  }

  private start(project: RenderedWireframe, pageId: string): WireframeRuntime {
    const source = project.rendered.pages.get(pageId)
    if (source === undefined) throw new Error('The selected wireframe page is unavailable')
    const document = cleaned(readHtml(source))
    const { width, height } = windowOf(document)
    const context = wireframePageContext(project, pageId)
    this.app ??= copyOf(context.appStateDefaults)
    return new WireframeRuntime({
      document, width, window: height, cascade: this.cascadeOf(document, project.rendered.css, width, height),
      route: context.routeId, app: this.app, page: context.pageStateDefaults, close: this.close,
      leads: route => project.routePages.has(route) || project.siblingRoutes.has(route),
    }, this.now)
  }

  private cascadeOf(document: HtmlDocument, engine: string, width: number, height: number): Cascade {
    const own = document.root.all(element => element.tag === 'style').map(element => element.text).join('\n')
    const css = `${own}\n${engine}\nhtml,body{min-height:100%;margin:0}`
    const known = this.cascade
    if (known && known.css === css && known.width === width && known.height === height) return known.made
    const made = new Cascade([css], { width, height })
    this.cascade = { css, width, height, made }
    return made
  }
}
