import { useMemo } from 'react'
import { isProjectOwnedChannelRecord } from '@nessie/schemas'

import type { ChannelRecord } from '../../lib/api-client'
import type { AgentNavigationRecord } from '../../lib/navigation-read-projections'
import {
  type SidebarPerson,
  type SidebarProject,
  type StarredItem,
  type VisibleStarredEntry,
} from './types'

type UseVisibleStarredEntriesInput = {
  agentById: ReadonlyMap<string, AgentNavigationRecord>
  channelById: Map<string, ChannelRecord>
  projectById: Map<string, SidebarProject>
  sidebarPeople: SidebarPerson[]
  starred: StarredItem[]
  starredProjectIds: Set<string>
}

/** What Starred lists, in the order it was starred, from what the shell knows. */
export const resolveVisibleStarredEntries = ({
  agentById,
  channelById,
  projectById,
  sidebarPeople,
  starred,
  starredProjectIds,
}: UseVisibleStarredEntriesInput): VisibleStarredEntry[] => {
  const entries: VisibleStarredEntry[] = []
  const projectEntryById = new Map<string, Extract<VisibleStarredEntry, { type: 'project' }>>()

  const addProjectEntry = (
    project: SidebarProject,
    channelsToShow: ChannelRecord[],
    starredProject: boolean,
  ) => {
    const existing = projectEntryById.get(project.id)
    if (existing) {
      if (starredProject) {
        existing.channels = channelsToShow
        existing.starred = true
        return
      }

      const existingChannelIds = new Set(existing.channels.map((channel) => channel.id))
      existing.channels = [
        ...existing.channels,
        ...channelsToShow.filter((channel) => !existingChannelIds.has(channel.id)),
      ]
      return
    }

    const entry: Extract<VisibleStarredEntry, { type: 'project' }> = {
      channels: channelsToShow,
      project,
      starred: starredProject,
      type: 'project',
    }
    projectEntryById.set(project.id, entry)
    entries.push(entry)
  }

  for (const item of starred) {
    if (item.type === 'project') {
      const project = projectById.get(item.id)
      if (project) {
        addProjectEntry(project, project.channels, true)
      }
      continue
    }

    if (item.type === 'channel') {
      const channel = channelById.get(item.id)
      if (!channel || !isProjectOwnedChannelRecord(channel)) continue

      // A DM is stored in a project — a private agent's home DM in its team's
      // — but is nobody's project channel, so it is starred on its own and
      // never listed as a channel under that project.
      if (channel.scope === 'standalone' || channel.type === 'dm') {
        entries.push({ channel, type: 'channel' })
        continue
      }

      if (starredProjectIds.has(channel.projectId)) continue

      const project = projectById.get(channel.projectId)
      if (project) {
        addProjectEntry(project, [channel], false)
      }
      continue
    }

    if (item.type === 'agent') {
      const agent = agentById.get(item.id)
      if (agent) {
        entries.push({ agent, type: 'agent' })
      }
      continue
    }

    const person = sidebarPeople.find((candidate) => candidate.id === item.id)
    if (person) {
      entries.push({ person, type: 'user' })
    }
  }

  return entries
}

export const useVisibleStarredEntries = ({
  agentById,
  channelById,
  projectById,
  sidebarPeople,
  starred,
  starredProjectIds,
}: UseVisibleStarredEntriesInput): VisibleStarredEntry[] =>
  useMemo(
    () => resolveVisibleStarredEntries({
      agentById, channelById, projectById, sidebarPeople, starred, starredProjectIds,
    }),
    [agentById, channelById, projectById, sidebarPeople, starred, starredProjectIds],
  )
