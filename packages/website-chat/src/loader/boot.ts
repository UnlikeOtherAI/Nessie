import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import type { WebsiteChatHandle, WebsiteChatI18n, WebsiteChatTransport } from '../index.js'

/*
 * What `chat.js` does once, with the page's globals passed in so the guard
 * is testable without a DOM: read the key from the script tag, take the
 * API origin from the script's own `src`, claim `window.NessieChat` before
 * anything async (a second tag is refused at once), fetch the config, and
 * mount. A refused config mounts nothing and says why in one console.info
 * line — never an alert, never a broken bubble.
 */

export type NessieChatGlobal = {
  open(): void; close(): void; destroy(): void; setI18n(adapter: WebsiteChatI18n): void
}

export type LoaderScope = { NessieChat?: NessieChatGlobal; NessieChatI18n?: WebsiteChatI18n }

export type LoaderScript = { src: string; key: string | undefined }

export type LoaderDeps = {
  scope: LoaderScope
  /** `document.currentScript`, reduced to what the loader reads; null when the script was not loaded by a tag. */
  script: LoaderScript | null
  createTransport(apiOrigin: string, key: string): WebsiteChatTransport
  mount(config: WebsiteChatPublicConfig, transport: WebsiteChatTransport): WebsiteChatHandle
  info(line: string): void
}

const reasons: Record<string, string> = {
  ORIGIN_NOT_ALLOWED: "this page's domain is not in the widget's allowed domains",
  HTTP_404: 'no widget has this key',
  WIDGET_TURNED_OFF: 'the chat is turned off in Nessie',
}

export const refusalLine = (detail: unknown): string => {
  const code = detail instanceof Error ? detail.message : String(detail)
  return `Nessie chat did not load: ${reasons[code] ?? code}`
}

/**
 * The page's localStorage, or nothing: a site in a frame, or a browser that
 * blocks third-party storage, throws on the property itself, and the bubble
 * must still appear — only the reload then forgets the conversation.
 */
export const storageOrNone = (scope: { localStorage?: Storage }): Storage | false => {
  try {
    const storage = scope.localStorage
    if (!storage) return false
    storage.getItem('nessie-chat')
    return storage
  } catch {
    return false
  }
}

export const bootLoader = async (deps: LoaderDeps): Promise<NessieChatGlobal | null> => {
  if (deps.scope.NessieChat) {
    deps.info('Nessie chat is already on this page; the second script tag was ignored.')
    return null
  }
  if (!deps.script) {
    deps.info('Nessie chat: the script must be loaded by a <script> tag.')
    return null
  }
  const key = deps.script.key?.trim()
  if (!key) {
    deps.info('Nessie chat: the <script> tag needs a data-key attribute.')
    return null
  }
  let handle: WebsiteChatHandle | null = null
  let destroyed = false
  const api: NessieChatGlobal = {
    open: () => handle?.open(),
    close: () => handle?.close(),
    setI18n: (adapter) => {
      deps.scope.NessieChatI18n = adapter
      handle?.setI18n(adapter)
    },
    destroy: () => {
      destroyed = true
      handle?.destroy()
      handle = null
      delete deps.scope.NessieChat
    },
  }
  deps.scope.NessieChat = api
  try {
    const transport = deps.createTransport(new URL(deps.script.src).origin, key)
    const config = await transport.config()
    // Destroyed while the config was on its way: nothing mounts after the page let go.
    if (destroyed) return null
    handle = deps.mount(config, transport)
    if (deps.scope.NessieChatI18n) handle.setI18n(deps.scope.NessieChatI18n)
    return api
  } catch (detail) {
    delete deps.scope.NessieChat
    deps.info(refusalLine(detail))
    return null
  }
}
