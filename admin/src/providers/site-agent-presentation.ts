import type { SiteAgentRail } from './site-agent-context'

/** Preparing an action must not rerender a page whose assistant is already closed. */
export const prepareSiteAgentPageAction = async ({ rail, wide, fallbackOpen, closeFallback }: {
  rail: SiteAgentRail | undefined
  wide: boolean
  fallbackOpen: boolean
  closeFallback: () => void
}): Promise<void> => {
  if (rail) {
    if (!rail.open || rail.wide) return
    rail.close()
  } else {
    if (wide || !fallbackOpen) return
    closeFallback()
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 350))
}
