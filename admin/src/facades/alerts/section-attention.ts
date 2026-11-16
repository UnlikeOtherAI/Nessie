import { useMemo } from 'react'

import { useFocusMode } from '../../providers/FocusModeProvider'
import { useChannels } from '../channels/hooks'
import { useAttentionSummary, type AttentionSummary } from './hooks'

/**
 * What is waiting, by the section a person would open to see it. One count for
 * every place that says so outside the section itself: the rail, the phone tab
 * bar, the native shell's tabs and the app icon. A section the admin does not
 * count is absent, and its readers take that as 0.
 */
/**
 * The sections that are counted. Each is a surface registry section name, the
 * vocabulary `nessie:screen` posts (docs/navigation/overview.md §9/§10); the
 * names are spelled here because a facade may not import the navigation layer.
 */
export type CountedSection = 'channels' | 'knowledge' | 'projects'

export type SectionAttention = {
  badges: Record<CountedSection, number>
  /** Per project: its channels' unread with its assigned work and its docs. */
  projects: Record<string, number>
  total: number
}

type CountedChannel = { projectId?: string | null; unreadCount?: number }

// Projects and Docs do not own another unread store: this combines the channel
// records with the server-owned alert summary.
export const sectionAttentionCounts = (
  channels: readonly CountedChannel[],
  attention: Pick<AttentionSummary, 'assignedWork' | 'knowledge'> | undefined,
): SectionAttention => {
  const projects: Record<string, number> = {}
  const add = (projectId: string, count: number): void => {
    if (count > 0) projects[projectId] = (projects[projectId] ?? 0) + count
  }
  let channelCount = 0
  for (const channel of channels) {
    const unread = channel.unreadCount ?? 0
    channelCount += unread
    if (channel.projectId) add(channel.projectId, unread)
  }
  for (const section of [attention?.assignedWork, attention?.knowledge]) {
    for (const [projectId, count] of Object.entries(section?.projects ?? {})) add(projectId, count)
  }
  const assignedWork = attention?.assignedWork.total ?? 0
  const knowledge = attention?.knowledge.total ?? 0
  return {
    badges: { channels: channelCount, knowledge, projects: assignedWork },
    projects,
    total: channelCount + assignedWork + knowledge,
  }
}

const QUIET: SectionAttention = {
  badges: { channels: 0, knowledge: 0, projects: 0 },
  projects: {},
  total: 0,
}
const NO_CHANNELS: readonly CountedChannel[] = []

/** The counts as they stand; nothing calls out while Focus is on. */
export const useSectionAttention = (): SectionAttention => {
  const { focusModeEnabled } = useFocusMode()
  const { data: channels = NO_CHANNELS } = useChannels()
  const { data: attention } = useAttentionSummary()
  return useMemo(
    () => (focusModeEnabled ? QUIET : sectionAttentionCounts(channels, attention)),
    [attention, channels, focusModeEnabled],
  )
}

/** What a navigation button says is waiting behind it: a section, or a project shortcut. */
export const navigationItemWaiting = (
  attention: SectionAttention,
  item: { id: string },
): number => (item.id.startsWith('project:')
  ? attention.projects[item.id.slice('project:'.length)] ?? 0
  : attention.badges[item.id as CountedSection] ?? 0)

/** A count as a badge draws it. */
export const attentionBadgeText = (count: number): string => (count > 99 ? '99+' : String(count))
