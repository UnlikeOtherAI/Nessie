import type { SiteAgentRail } from './site-agent-context'

/** Preparing an action must not rerender a page whose assistant is already closed. */
export const prepareSiteAgentPageAction = async ({ rail, wide, fallbackOpen, closeFallback, chatOpen, hideChat }: {
  rail: SiteAgentRail | undefined
  wide: boolean
  fallbackOpen: boolean
  closeFallback: () => void
  chatOpen?: boolean
  hideChat?: () => void
}): Promise<void> => {
  if (wide) return
  let closed = false
  if (chatOpen) { hideChat?.(); closed = true }
  if (rail) {
    if (rail.open) { rail.close(); closed = true }
  } else {
    if (fallbackOpen) { closeFallback(); closed = true }
  }
  if (closed) await new Promise<void>((resolve) => setTimeout(resolve, 350))
}
