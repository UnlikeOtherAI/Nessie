/**
 * Addresses that were published and are now part of another page. Each is
 * still written in every language, as a page that forwards the visitor and
 * search engines (`scripts/prerender.mjs`).
 */
export const movedPages: readonly { from: string; to: string }[] = [
  { from: '/development', to: '/software-factory' },
]
