import { useCallback, useEffect, useMemo, useState } from 'react'

import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { getCookie, getStoredJson, setCookie, setStoredJson } from '../../../lib/storage'
import type { RevealedChannel, SidebarProject } from '../types'
import {
  COLLAPSED_PROJECT_IDS_COOKIE,
  expandCollapsedProject,
  parseCollapsedProjectIds,
  retainCollapsedProjectIds,
  serializeCollapsedProjectIds,
} from './collapsed-projects'

/**
 * Which agents' conversation lists the reader left open, by agent id. A
 * per-device convenience like the section collapse cookies, so a reload draws
 * the menu the reader left rather than folding it shut and reopening it.
 */
const AGENTS_EXPANDED_KEY = 'nessie.sidebar.agent-conversations-expanded'

const readAgentsExpanded = (): Record<string, boolean> => {
  const stored = getStoredJson(AGENTS_EXPANDED_KEY)
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(Object.entries(stored).filter(([, open]) => typeof open === 'boolean'))
}

/** Whether the reader left Calendars open: a per-device convenience, open until they fold it. */
const CALENDARS_EXPANDED_KEY = 'nessie.sidebar.calendars-expanded'
const CALENDARS_GROUP = groupExpansionId('calendars')

export const CHANNELS_GROUPS = ['starred', 'projects', 'channels', 'dms'] as const
export type ChannelsGroupId = (typeof CHANNELS_GROUPS)[number]

export const projectExpansionId = (projectId: string): string => `project:${projectId}`
export const agentExpansionId = (agentId: string): string => `agent:${agentId}`

type ChannelsMenuExpansionInput = {
  /** Each section's fold, which the shell remembers in a cookie of its own. */
  groups: Record<ChannelsGroupId, { collapsed: boolean; toggle: () => void }>
  pathname: string
  revealedChannel: RevealedChannel | null
  /** The agent whose DM is the room on screen, if it is one. */
  selectedAgentId: string | undefined
  sidebarProjects: SidebarProject[]
  sidebarProjectsLoaded: boolean
}

/**
 * What is open in the Channels menu, answered from where each thing has
 * always been remembered: the sections in the shell's cookies, the projects
 * in `collapsedProjectIds`, each agent's conversations on this device, and an
 * agent's Tickets and Documents for as long as the menu is on screen.
 */
export const useChannelsMenuExpansion = ({
  groups,
  pathname,
  revealedChannel,
  selectedAgentId,
  sidebarProjects,
  sidebarProjectsLoaded,
}: ChannelsMenuExpansionInput) => {
  const [collapsedProjectIds, setCollapsedProjectIds] = useState(() =>
    parseCollapsedProjectIds(getCookie(COLLAPSED_PROJECT_IDS_COOKIE)))
  const [agentsExpanded, setAgentsExpanded] = useState(readAgentsExpanded)
  const [calendarsExpanded, setCalendarsExpanded] = useState(() => getStoredJson(CALENDARS_EXPANDED_KEY) !== false)
  const [folds, setFolds] = useState<Record<string, boolean>>({})

  const persistCollapsedProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_PROJECT_IDS_COOKIE, serializeCollapsedProjectIds(projectIds))
  }, [])

  // Drop what is remembered of projects that no longer exist, once the list
  // has loaded: before that, every project looks deleted.
  useEffect(() => {
    if (!sidebarProjectsLoaded) return

    setCollapsedProjectIds((current) => {
      const next = retainCollapsedProjectIds(current, sidebarProjects)
      if (next.size === current.size) return current
      persistCollapsedProjectIds(next)
      return next
    })
  }, [persistCollapsedProjectIds, sidebarProjects, sidebarProjectsLoaded])

  // A channel nobody can see is not a channel that was created: a channel added
  // to a project whose list is closed opens that list. Keyed by the new
  // channel's id, so collapsing the project and adding another one opens it
  // again — and so this never fights a collapse the person performs afterwards.
  useEffect(() => {
    const projectId = revealedChannel?.projectId
    if (!projectId) return

    setCollapsedProjectIds((current) => {
      const next = expandCollapsedProject(current, projectId)
      if (next === current) return current
      persistCollapsedProjectIds(next)
      return next as Set<string>
    })
  }, [persistCollapsedProjectIds, revealedChannel])

  // Arriving in an agent's DM opens its conversations; closing them afterwards
  // sticks until the reader arrives again.
  useEffect(() => {
    if (!selectedAgentId) return
    setAgentsExpanded((current) =>
      (current[selectedAgentId] === true ? current : { ...current, [selectedAgentId]: true }))
  }, [pathname, selectedAgentId])

  const controller = useMemo<SidebarMenuExpansionController>(() => {
    const group = (id: string) =>
      CHANNELS_GROUPS.find((candidate) => groupExpansionId(candidate) === id)
    return {
      isExpanded: (id, fallback) => {
        const section = group(id)
        if (section) return !groups[section].collapsed
        if (id === CALENDARS_GROUP) return calendarsExpanded
        if (id.startsWith('project:')) return !collapsedProjectIds.has(id.slice('project:'.length))
        if (id.startsWith('agent:')) return agentsExpanded[id.slice('agent:'.length)] ?? fallback
        return folds[id] ?? fallback
      },
      toggle: (id, expanded) => {
        const section = group(id)
        if (section) {
          groups[section].toggle()
          return
        }
        if (id === CALENDARS_GROUP) {
          setStoredJson(CALENDARS_EXPANDED_KEY, !expanded)
          setCalendarsExpanded(!expanded)
          return
        }
        if (id.startsWith('project:')) {
          const projectId = id.slice('project:'.length)
          setCollapsedProjectIds((current) => {
            const next = new Set(current)
            if (next.has(projectId)) next.delete(projectId)
            else next.add(projectId)
            persistCollapsedProjectIds(next)
            return next
          })
          return
        }
        if (id.startsWith('agent:')) {
          const agentId = id.slice('agent:'.length)
          setStoredJson(AGENTS_EXPANDED_KEY, { ...readAgentsExpanded(), [agentId]: !expanded })
          setAgentsExpanded((current) => ({ ...current, [agentId]: !expanded }))
          return
        }
        setFolds((current) => ({ ...current, [id]: !expanded }))
      },
    }
  }, [agentsExpanded, calendarsExpanded, collapsedProjectIds, folds, groups, persistCollapsedProjectIds])

  return { collapsedProjectIds, controller }
}
