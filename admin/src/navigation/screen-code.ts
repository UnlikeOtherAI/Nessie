// Screen code a navigation is about to need (docs/standards/admin/first-load.md).
//
// A screen's code loads with its lazy route. The router declares those routes
// and sits above this layer, so navigation may not import it
// (scripts/lint-admin-layers.mjs). The router hands its loader down instead:
// `router-lazy-pages.ts` registers it as the router module loads, and
// `prewarm.ts` starts it beside the destination's first read.

let conversationScreenCode: (() => void) | null = null

/** Called once, by the router's lazy-page module, with the conversation screen's loader. */
export const registerConversationScreenCode = (preload: () => void): void => {
  conversationScreenCode = preload
}

/** Start downloading the conversation screen. Nothing happens before the router has loaded. */
export const preloadConversationScreenCode = (): void => {
  conversationScreenCode?.()
}
