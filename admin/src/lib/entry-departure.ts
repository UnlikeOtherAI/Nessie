import { readTenantHandoff, toBrowserEntryHandoffUrl } from './tenant-session-handoff'

type DepartureHost = {
  readScope: () => string | null
  prepare: (href: string) => Promise<string>
  leave: (href: string) => void
  abandon?: () => void
}

/** A cancelled document navigation may outlive its proof, but never its session or destination. */
export const createEntryDeparture = (href: string, host: DepartureHost) => {
  const target = new URL(href)
  const handoff = readTenantHandoff(href)
  const cleanHref = handoff ? new URL(handoff.cleanPath, target.origin).href : href
  const scope = host.readScope()
  const run = async (isCurrent: () => boolean, stayInBrowser: boolean): Promise<void> => {
    if (!isCurrent()) return
    if (host.readScope() !== scope) { host.abandon?.(); return }
    if (!handoff) { host.leave(href); return }
    // A signed-out, replaced or switched session cannot renew the old departure.
    if (!scope) { host.abandon?.(); return }
    let renewed: string
    try { renewed = await host.prepare(cleanHref) } catch (error) {
      if (isCurrent() && host.readScope() !== scope) host.abandon?.()
      throw error
    }
    if (!isCurrent()) return
    if (host.readScope() === scope) host.leave(stayInBrowser ? toBrowserEntryHandoffUrl(renewed) : renewed)
    else host.abandon?.()
  }
  return {
    leave: () => host.leave(href),
    retry: (isCurrent: () => boolean): Promise<void> => run(isCurrent, false),
    openInBrowser: (isCurrent: () => boolean): Promise<void> => run(isCurrent, true),
  }
}
