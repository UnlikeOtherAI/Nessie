import type {
  WebsiteChatConversation,
  WebsiteChatEvent,
  WebsiteChatMessage,
  WebsiteChatPublicConfig,
  WebsiteChatStartInput,
  WebsiteChatVisitorMessageInput,
} from '@nessie/schemas'

/*
 * The website chat widget — the speech bubble a team puts on its own site.
 * The shapes below are the package's whole public surface; the design and
 * every state it draws are in docs/plans/2026-10-16-website-chat/widget.md.
 *
 * This file is the contract the admin's preview and the landing page build
 * against. The implementation lands beside it in src/widget, src/transport
 * and src/loader.
 */

import type { WebsiteChatI18n } from './localization.js'
export { websiteChatDefaultTexts } from './localization.js'
export type { WebsiteChatI18n } from './localization.js'

export type WebsiteChatConversationRef = { conversationId: string; visitorToken: string }

export type WebsiteChatTransport = {
  config(): Promise<WebsiteChatPublicConfig>
  start(input: WebsiteChatStartInput): Promise<WebsiteChatConversation>
  resume(conversationId: string, visitorToken: string): Promise<WebsiteChatConversation | null>
  send(conversation: WebsiteChatConversationRef, input: WebsiteChatVisitorMessageInput): Promise<WebsiteChatMessage>
  /** Resolves with the events after `cursor`, waiting up to `waitMs` for the first one. */
  events(
    conversation: WebsiteChatConversationRef,
    cursor: string | null,
    waitMs: number,
  ): Promise<{ events: WebsiteChatEvent[]; cursor: string | null }>
}

/** The states a preview can jump to without a transport round-trip. */
export type WebsiteChatPreviewState = 'closed' | 'form' | 'chat' | 'handover' | 'resolved' | 'offline'

export type WebsiteChatWidgetEvent =
  | { type: 'opened' }
  | { type: 'closed' }
  | { type: 'started'; conversationId: string }
  | { type: 'sent'; messageId: string }
  | { type: 'error'; detail: unknown }

export type WebsiteChatMountOptions = {
  /** `viewport` fixes the widget to the page corner; `container` positions it inside `host`. */
  placement: 'viewport' | 'container'
  /** Required for `container`; defaults to `document.body` for `viewport`. */
  host?: HTMLElement
  config: WebsiteChatPublicConfig
  transport: WebsiteChatTransport
  /** The page the visitor is on, sent with the first message. */
  pageUrl: string
  /** Where the conversation is remembered between loads; `false` remembers nothing (previews). */
  storage?: Storage | false
  /** Overrides `appearance.language`. */
  language?: string
  i18n?: WebsiteChatI18n
  onEvent?: (event: WebsiteChatWidgetEvent) => void
}

export type WebsiteChatHandle = {
  open(): void
  close(): void
  /** Re-renders with new appearance or intake; the preview calls it on every autosave. */
  update(config: WebsiteChatPublicConfig): void
  /** Apply a loaded website catalogue or a language switch without losing the conversation. */
  setI18n(adapter: WebsiteChatI18n): void
  /** Preview only: shows a state with the demo script's messages. */
  show(state: WebsiteChatPreviewState): void
  destroy(): void
}

/** One turn of the demo conversation a preview or the landing page plays. */
export type DemoScriptTurn = { author: 'visitor' | 'agent' | 'person'; authorName?: string; text: string }
export type DemoScript = readonly DemoScriptTurn[]

export { mountWebsiteChat } from './widget/mount.js'
/** The six marks as path data on a 24 × 24 grid, drawn as 2 px outline strokes; the admin's picker draws the same. */
export { WEBSITE_CHAT_MARK_PATHS } from './widget/marks.js'
/** White, or the near-black, on a given accent; the admin's picker paints its choices with the same rule. */
export { textOnAccent } from './widget/contrast.js'
export { createApiTransport } from './transport/api.js'
export { createDemoTransport, DEFAULT_DEMO_SCRIPT } from './transport/demo.js'
