/*
 * The refusals of a website chat's admin routes, each in words with a stable
 * code (docs/plans/2026-10-16-website-chat/api.md → Admin routes). The route
 * answers `status`, `code`, `message` and, for a stale revision, the live
 * widget in `details` so the page redraws from it.
 */

export type WebsiteChatErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'WEBSITE_CHAT_AUTHORIZATION'
  | 'REVISION_STALE'
  | 'CHANNEL_REMOVED'
  | 'FOLDER_NOT_AVAILABLE'
  | 'SUPPORT_UNAVAILABLE'
  | 'AGENT_NAME_CONFLICT'

export class WebsiteChatError extends Error {
  constructor(
    readonly status: number,
    readonly code: WebsiteChatErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'WebsiteChatError'
  }
}

export const websiteChatNotFound = (): WebsiteChatError =>
  new WebsiteChatError(404, 'NOT_FOUND', 'Website chat not found')

export const websiteChatRemoved = (): WebsiteChatError =>
  new WebsiteChatError(409, 'CHANNEL_REMOVED', 'This website chat was removed')
