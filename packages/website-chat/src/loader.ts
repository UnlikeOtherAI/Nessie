import { bootLoader, storageOrNone, type NessieChatGlobal } from './loader/boot.js'
import { createApiTransport } from './transport/api.js'
import type { WebsiteChatI18n } from './localization.js'
import { mountWebsiteChat } from './widget/mount.js'

/*
 * The entry of `dist/chat.js`, the one script a website embeds:
 *   <script src="https://api.example/api/widget/v1/chat.js" data-key="wc_…" async></script>
 * It exports nothing, so the IIFE declares no global of its own;
 * `window.NessieChat = { open, close, destroy }` is set by the boot.
 */

declare global {
  interface Window {
    NessieChat?: NessieChatGlobal
    NessieChatI18n?: WebsiteChatI18n
  }
}

const current = document.currentScript

void bootLoader({
  scope: window,
  script: current instanceof HTMLScriptElement ? { src: current.src, key: current.dataset.key } : null,
  createTransport: (apiOrigin, key) => createApiTransport({ apiOrigin, key,
    browserPrimaryLanguage: () => window.NessieChatI18n?.locale || document.documentElement.lang
      || navigator.languages[0] || navigator.language,
  }),
  mount: (config, transport) =>
    mountWebsiteChat({
      placement: 'viewport',
      config,
      transport,
      i18n: window.NessieChatI18n,
      // The page without its query or fragment, which often carry a site's tokens or a person's details.
      pageUrl: `${location.origin}${location.pathname}`,
      storage: storageOrNone(window),
    }),
  info: (line) => console.info(line),
})
