import type { WebsiteChatTransport } from '../index.js'

/** Placeholder until the transport lands (docs/plans/2026-10-16-website-chat/api.md → Public routes). */
export const createApiTransport = (_input: { apiOrigin: string; key: string }): WebsiteChatTransport => {
  throw new Error('website chat API transport is not built yet')
}
