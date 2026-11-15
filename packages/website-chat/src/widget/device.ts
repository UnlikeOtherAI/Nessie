import type { WebsiteChatDevice } from '@nessie/schemas'

/** CSS pixels: the same groups apply when a visitor resizes or rotates the page. */
export const websiteChatDevice = (width: number): WebsiteChatDevice => {
  if (width < 768) return 'mobile'
  if (width < 1024) return 'tablet'
  return 'desktop'
}
