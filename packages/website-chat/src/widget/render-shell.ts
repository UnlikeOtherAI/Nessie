import type { WebsiteChatAppearance, WebsiteChatSize } from '@nessie/schemas'
import { textOnAccent, withAlpha } from './contrast.js'
import { h, svgMark } from './dom.js'
import { CLOSE_MARK_PATH, WEBSITE_CHAT_MARK_PATHS } from './marks.js'
import { WIDGET_STYLES } from './styles.js'

/*
 * The shell is what never gets rebuilt: the host with its open shadow root,
 * the stylesheet, the root the custom properties live on, the bubble, the
 * panel element itself and the polite live region. The open transition
 * runs on the panel element, so the panel's contents are rebuilt inside it
 * (render-panel.ts) rather than the panel being replaced.
 */

export const BUBBLE_SIZES: Record<WebsiteChatSize, number> = { small: 48, medium: 56, large: 64 }
export const Z_INDEX = 2147483000
export const PANEL_ID = 'nessie-chat-panel'

export type Shell = {
  host: HTMLElement
  shadow: ShadowRoot
  root: HTMLElement
  bubble: HTMLButtonElement
  panel: HTMLElement
  live: HTMLElement
}

/**
 * The stylesheet as a constructed sheet the shadow root adopts. That is CSSOM,
 * which a page's Content-Security-Policy does not govern, so a site whose
 * `style-src` forbids inline styles still draws the widget; a `<style>`
 * element is refused there and the widget falls apart over the page (proved
 * in Chromium, docs/plans/2026-10-16-website-chat/api.md → "Threats"). A
 * browser without constructable stylesheets (Safari before 16.4) would draw
 * nothing styled at all, so it gets the same text as a `<style>` element.
 */
const adoptStyles = (doc: Document, shadow: ShadowRoot): void => {
  const view = doc.defaultView
  if (view && 'adoptedStyleSheets' in shadow && 'replaceSync' in view.CSSStyleSheet.prototype) {
    const sheet = new view.CSSStyleSheet()
    sheet.replaceSync(WIDGET_STYLES)
    shadow.adoptedStyleSheets = [sheet]
    return
  }
  shadow.append(h(doc, 'style', {}, [WIDGET_STYLES]))
}

/** The host carries `data-nessie-chat` (the key) so a page can tell the widget mounted; viewport placement ids it. */
export const createShell = (doc: Document, placement: 'viewport' | 'container', key: string): Shell => {
  const host = doc.createElement('nessie-chat')
  host.setAttribute('data-nessie-chat', key)
  if (placement === 'viewport') host.id = 'nessie-chat'
  const position = placement === 'viewport' ? 'fixed' : 'absolute'
  host.style.cssText = `position:${position};inset:0;pointer-events:none;z-index:${Z_INDEX};display:block;`
  const shadow = host.attachShadow({ mode: 'open' })
  const root = h(doc, 'div', { class: 'nc', 'data-open': 'false', 'data-unread': 'false' })
  const bubble = h(doc, 'button', {
    class: 'bubble',
    type: 'button',
    'aria-expanded': 'false',
    'aria-controls': PANEL_ID,
  })
  const panel = h(doc, 'section', {
    class: 'panel',
    id: PANEL_ID,
    role: 'dialog',
    'aria-modal': 'false',
    'aria-hidden': 'true',
  })
  panel.inert = true
  const live = h(doc, 'div', { class: 'sr', 'aria-live': 'polite' })
  root.append(bubble, panel, live)
  adoptStyles(doc, shadow)
  shadow.append(root)
  return { host, shadow, root, bubble, panel, live }
}

/** The per-widget properties and attributes the stylesheet reads. */
export const applyAppearance = (shell: Shell, appearance: WebsiteChatAppearance): void => {
  const { root } = shell
  root.style.setProperty('--accent', appearance.accent)
  root.style.setProperty('--on-accent', textOnAccent(appearance.accent))
  root.style.setProperty('--ring', withAlpha(appearance.accent, 0.35))
  root.style.setProperty('--bubble', `${BUBBLE_SIZES[appearance.size]}px`)
  root.style.setProperty('--offset', `${appearance.offset}px`)
  root.dataset.corner = appearance.position
  root.dataset.shape = appearance.shape
  root.dataset.theme = appearance.theme
  shell.panel.setAttribute('aria-label', appearance.title)
}

/** The bubble's contents: the mark (or emoji), the × it crossfades to, the pill's label and the unread dot. */
export const renderBubble = (shell: Shell, doc: Document, appearance: WebsiteChatAppearance): void => {
  const mark = appearance.icon.kind === 'mark'
    ? svgMark(doc, WEBSITE_CHAT_MARK_PATHS[appearance.icon.name])
    : h(doc, 'i', { class: 'emoji' }, [appearance.icon.emoji])
  mark.classList.add('mark')
  const close = svgMark(doc, CLOSE_MARK_PATH)
  close.classList.add('x')
  shell.bubble.replaceChildren(
    h(doc, 'span', { class: 'icon' }, [mark, close]),
    h(doc, 'span', { class: 'label' }, [appearance.label]),
    h(doc, 'span', { class: 'dot' }),
  )
}
