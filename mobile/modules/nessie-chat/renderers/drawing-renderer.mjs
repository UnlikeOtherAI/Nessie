import { designName, starterWebsite } from '@nessie/schemas/design-starter'
import { starterWireframe } from '@nessie/schemas/wireframe-starter'
import { HtmlPage } from '../../../src/core/services/drawing/html-file'
import { WireframePlayer } from '../../../src/core/services/drawing/wireframe'

const players = new Map()
const pages = new Map()

function dispatch(request) {
  switch (request.action) {
    case 'openWireframe': {
      let player = players.get(request.screen)
      if (!player) {
        player = new WireframePlayer(request.close)
        players.set(request.screen, player)
      }
      const { body, draft, path, siblings } = request
      return draft ? player.follow(body, siblings, draft, path) : player.open(body, siblings, path)
    }
    case 'startDesign': {
      const { brief, home, kind, language, name } = request
      const title = (name.trim() || designName(brief) || request.title).replace(/[\\/]/g, '-')
      if (kind === 'website') return { title, body: starterWebsite({ language, title }) }
      return { title, body: JSON.stringify(starterWireframe({ home, title })) }
    }
    case 'openHtml': {
      const page = pages.get(request.screen) ?? new HtmlPage()
      pages.set(request.screen, page)
      return page.open(request)
    }
    case 'giveTexts':
      return pages.get(request.screen)?.give(request.texts) ?? null
    case 'act':
      return (players.get(request.screen) ?? pages.get(request.screen))?.act(request.name) ?? null
    case 'answer':
      return players.get(request.screen)?.answer(request.name, request.value) ?? null
    case 'leave':
      players.delete(request.screen)
      pages.delete(request.screen)
      return null
    default:
      return null
  }
}

export function run(requestJson) {
  try {
    return JSON.stringify({ value: dispatch(JSON.parse(requestJson)) })
  } catch {
    return '{}'
  }
}

export function clear() {
  players.clear()
  pages.clear()
}
