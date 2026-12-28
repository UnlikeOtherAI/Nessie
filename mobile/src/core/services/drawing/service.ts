import type { ChatModule } from '../../../../modules/nessie-chat/platform'
import type { T3SessionAsk, T3Sessions } from '../t3-sessions'
import type { HtmlPage, HtmlRequest } from './html-file'
import type { DraftFile, WireframePlayer } from './wireframe'

type StartDesign = {
  action: 'startDesign'
  kind: 'website' | 'wireframe'
  /** What it is for, and what the person calls it. Without either it has the `title` of its kind. */
  brief: string
  name: string
  title: string
  home: string
  language: string
}

/**
 * Pages and coding sessions made elsewhere, read here and drawn by the native screens. Swift and Kotlin send one
 * request at a time over the app's own module and get one reply; nothing in a page is run and nothing it names is
 * fetched.
 */
type Request = { screen: string } & (
  | { action: 'openWireframe'; body: string; siblings: string[]; path?: string; close: string; draft?: DraftFile[] }
  | ({ action: 'openHtml' } & HtmlRequest)
  | { action: 'giveTexts'; texts: Record<string, string | null> }
  | { action: 'act'; name: string }
  | { action: 'answer'; name: string; value: string }
  | StartDesign
  | { action: 'session'; ask: T3SessionAsk }
  | { action: 'leave' }
)

export class DrawingService {
  /** The packages and HTML files that screens have open, by the screen's own name. */
  private readonly players = new Map<string, WireframePlayer>()
  private readonly pages = new Map<string, HtmlPage>()
  private sessions: T3Sessions | null = null

  async run(request: Request): Promise<unknown> {
    switch (request.action) {
      case 'openWireframe': {
        // The engine is large and few people open a wireframe, so it loads with the first one.
        const { WireframePlayer } = await import('./wireframe')
        let player = this.players.get(request.screen)
        if (!player) {
          player = new WireframePlayer(request.close)
          this.players.set(request.screen, player)
        }
        const { body, draft, path, siblings } = request
        return draft ? player.follow(body, siblings, draft, path) : player.open(body, siblings, path)
      }
      case 'startDesign': {
        // The page a design starts from, and its name: the web's own.
        const { designName, starterWebsite } = await import('@nessie/schemas/design-starter')
        const { brief, home, kind, language, name } = request
        const title = (name.trim() || designName(brief) || request.title).replace(/[\\/]/g, '-')
        if (kind === 'website') return { title, body: starterWebsite({ language, title }) }
        const { starterWireframe } = await import('@nessie/schemas/wireframe-starter')
        return { title, body: JSON.stringify(starterWireframe({ home, title })) }
      }
      case 'openHtml': {
        const { HtmlPage } = await import('./html-file')
        const page = this.pages.get(request.screen) ?? new HtmlPage()
        this.pages.set(request.screen, page)
        return page.open(request)
      }
      case 'giveTexts': return this.pages.get(request.screen)?.give(request.texts) ?? null
      case 'act':
        return (this.players.get(request.screen) ?? this.pages.get(request.screen))?.act(request.name) ?? null
      case 'answer': return this.players.get(request.screen)?.answer(request.name, request.value) ?? null
      case 'session': {
        const { T3Sessions } = await import('../t3-sessions')
        this.sessions ??= new T3Sessions()
        return this.sessions.run(request.screen, request.ask)
      }
      case 'leave':
        this.sessions?.leave(request.screen)
        this.players.delete(request.screen)
        this.pages.delete(request.screen)
        return null
      default: return null
    }
  }
  /** Releases cached wireframe players, HTML page DOMs and coding sessions when backgrounded or low on memory. */
  clear(): void {
    this.sessions?.clear()
    this.players.clear()
    this.pages.clear()
  }
}

let activeDrawingService: DrawingService | null = null

export const clearDrawingCache = (): void => { activeDrawingService?.clear() }

type Bridge = Pick<ChatModule, 'drawingConnected' | 'drawingReply'> & {
  addListener(event: 'onDrawing', listener: (message: { id: string; request: string }) => void): { remove(): void }
}

/** Answers the native screens until the returned function is called. */
export const installDrawings = (bridge: Bridge | null, service = new DrawingService()): (() => void) | undefined => {
  // A build older than this file has no such functions.
  if (!bridge?.drawingReply) return undefined
  activeDrawingService = service
  const subscription = bridge.addListener('onDrawing', ({ id, request }) => {
    const answer = async (): Promise<string> => {
      try {
        return JSON.stringify({ value: await service.run(JSON.parse(request) as Request) })
      } catch {
        // The screen says in its own words that it could not draw. What the document holds is never logged.
        return '{}'
      }
    }
    void answer().then(reply => bridge.drawingReply?.(id, reply))
  })
  bridge.drawingConnected?.(true)
  return () => {
    if (activeDrawingService === service) activeDrawingService = null
    service.clear()
    subscription.remove()
    bridge.drawingConnected?.(false)
  }
}
