import type { ChatModule } from '../../../../modules/nessie-chat/platform'
import type { HtmlPage, HtmlRequest } from './html-file'
import type { WireframePlayer } from './wireframe'

/**
 * Pages made elsewhere, read here and drawn by the native screens. Swift and Kotlin send one request at a time over
 * the app's own module and get one reply; nothing in a page is run and nothing it names is fetched.
 */
type Request = { screen: string } & (
  | { action: 'openWireframe'; body: string; siblings: string[]; path?: string; close: string }
  | ({ action: 'openHtml' } & HtmlRequest)
  | { action: 'giveTexts'; texts: Record<string, string | null> }
  | { action: 'act'; name: string }
  | { action: 'answer'; name: string; value: string }
  | { action: 'startWireframe'; title: string; home: string; about: string; footer: string }
  | { action: 'leave' }
)

export class DrawingService {
  /** The packages and HTML files that screens have open, by the screen's own name. */
  private readonly players = new Map<string, WireframePlayer>()
  private readonly pages = new Map<string, HtmlPage>()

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
        return player.open(request.body, request.siblings, request.path)
      }
      case 'startWireframe': {
        // A new wireframe is not empty: it opens with two pages that lead to each other, as on the web.
        const { starterWireframe } = await import('@nessie/schemas/wireframe-starter')
        const { title, home, about, footer } = request
        return { body: JSON.stringify(starterWireframe({ title, home, about, footer })) }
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
      case 'leave':
        this.players.delete(request.screen)
        this.pages.delete(request.screen)
        return null
      default: return null
    }
  }
}

type Bridge = Pick<ChatModule, 'drawingConnected' | 'drawingReply'> & {
  addListener(event: 'onDrawing', listener: (message: { id: string; request: string }) => void): { remove(): void }
}

/** Answers the native screens until the returned function is called. */
export const installDrawings = (bridge: Bridge | null, service = new DrawingService()): (() => void) | undefined => {
  // A build older than this file has no such functions.
  if (!bridge?.drawingReply) return undefined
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
    subscription.remove()
    bridge.drawingConnected?.(false)
  }
}
