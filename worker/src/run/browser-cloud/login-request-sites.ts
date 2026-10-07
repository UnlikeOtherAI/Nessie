import { findLiveSessionsForRun, liveTabs, type CloudBrowserDeps } from '@nessie/browser-cloud'
import { BrowserTabHandleSchema } from '@nessie/schemas'
import { z } from 'zod'

import { acquireCdp } from './session-pool.js'
import { poolFor } from './browser-tool-access.js'
import { sessionScrub } from './secure-entry-output.js'

export const LoginSitesSchema = z.array(z.object({
  label: z.string().trim().min(1).max(40), tab: BrowserTabHandleSchema,
}).strict()).max(6)

/** The worker reads hosts only from the caller's owned live tabs. */
export const resolveLoginSites = async (
  deps: CloudBrowserDeps,
  input: { runId: string; session: 'personal' | 'team'; sites: z.infer<typeof LoginSitesSchema> },
): Promise<Array<{ label: string; host: string }> | null> => {
  if (input.sites.length === 0) return []
  const sessions = await findLiveSessionsForRun(deps.prisma, input.runId, input.session)
  if (sessions.length !== 1) return null
  const session = sessions[0]
  if (!session) return null
  const cdp = await acquireCdp(poolFor(deps), session.id)
  if (!cdp) return null
  const tabs = await liveTabs(deps.prisma, { cdp, sessionId: session.id })
  const scrub = await sessionScrub(deps, deps.prisma, session.id)
  const sites: Array<{ label: string; host: string }> = []
  for (const requested of input.sites) {
    const tab = tabs.find((candidate) => candidate.handle === requested.tab)
    if (!tab) return null
    try {
      const url = new URL(tab.url)
      if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) return null
      sites.push({ label: requested.label, host: scrub(url.hostname).slice(0, 253) })
    } catch { return null }
  }
  return sites
}
