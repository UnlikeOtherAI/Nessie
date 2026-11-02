import type { ReactNode } from 'react'
import type { SiteAgentRail } from './site-agent-context'

/** Page contributions update the global rail without rerendering every contributing page. */
export const createSiteAgentRailStore = () => {
  const rails = new Map<string, SiteAgentRail>()
  const help = new Map<string, { path: string; content: ReactNode }>()
  const listeners = new Set<() => void>()
  let revision = 0
  const publish = () => { revision += 1; for (const listener of listeners) listener() }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => revision,
    rail: (path: string) => [...rails.values()].find((value) => value.path === path),
    help: (path: string) => [...help.values()].find((value) => value.path === path)?.content,
    registerRail: (id: string, value: SiteAgentRail) => {
      rails.set(id, value)
      publish()
      return () => { if (rails.get(id) === value) { rails.delete(id); publish() } }
    },
    registerHelp: (id: string, path: string, content: ReactNode) => {
      const value = { path, content }
      help.set(id, value)
      publish()
      return () => { if (help.get(id) === value) { help.delete(id); publish() } }
    },
  }
}
export type SiteAgentRailStore = ReturnType<typeof createSiteAgentRailStore>
