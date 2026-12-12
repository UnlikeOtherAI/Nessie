import { readTeamContentContext, scopedContentStorageKey } from '../../../lib/team-content-context'
import { useState } from 'react'

const keyFor = (agentId: string): string => `nessie.browserShareBanner.${agentId}`

/** Client-local dismissal for the shared-browser reminder. */
export const useBrowserShareBanner = (agentId: string | undefined) => {
  const key = agentId ? scopedContentStorageKey(keyFor(agentId), readTeamContentContext()) : null
  const [dismissed, setDismissed] = useState(() => {
    if (!key) return true
    try { return window.localStorage.getItem(key) === 'dismissed' } catch { return false }
  })
  const dismiss = () => {
    setDismissed(true)
    if (!key) return
    try { window.localStorage.setItem(key, 'dismissed') } catch { /* show it next time */ }
  }
  return { dismiss, dismissed }
}
