import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ExecutorSessionsWaitingCountSchema } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { useChannels } from '../channels/hooks'
import { SECTION_COUNT_POLL_MS, useCommsAttentionCount } from '../comms/overview'
import { executorKeys } from '../executors/keys'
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
export type CountedSection = 'channels' | 'comms' | 'dev' | 'knowledge' | 'projects'

export type SectionAttention = {
  badges: Record<CountedSection, number>
  /** Per project: its channels' unread with its assigned work and its docs. */
  projects: Record<string, number>
  total: number
}

type CountedChannel = { projectId?: string | null; unreadCount?: number }

/**
 * The two sections whose number is a read of their own: Clients, the
 * customer conversations waiting on the reader's team, and Dev, the coding
 * sessions waiting on the reader's answer. Absent while unread or not the
 * reader's section.
 */
export type SectionReads = { comms?: number | undefined; dev?: number | undefined }

// Projects and Docs do not own another unread store: this combines the channel
// records with the server-owned alert summary and the two sections' own reads.
export const sectionAttentionCounts = (
  channels: readonly CountedChannel[],
  attention: Pick<AttentionSummary, 'assignedWork' | 'knowledge'> | undefined,
  reads: SectionReads = {},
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
  const comms = reads.comms ?? 0
  const dev = reads.dev ?? 0
  return {
    badges: { channels: channelCount, comms, dev, knowledge, projects: assignedWork },
    projects,
    total: channelCount + comms + dev + assignedWork + knowledge,
  }
}

const QUIET: SectionAttention = {
  badges: { channels: 0, comms: 0, dev: 0, knowledge: 0, projects: 0 },
  projects: {},
  total: 0,
}
const NO_CHANNELS: readonly CountedChannel[] = []

/**
 * The Dev button's number: the reader's coding sessions waiting on an answer
 * they can give here. One small read on a half-minute clock; a session change
 * on the activity socket re-reads it sooner (`executorKeys.waitingCount`).
 */
const useDevWaitingCount = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    queryKey: executorKeys.waitingCount, enabled, refetchInterval: SECTION_COUNT_POLL_MS,
    queryFn: async () => ExecutorSessionsWaitingCountSchema.parse(
      await api.get('/api/executor-sessions/waiting-count'),
    ).count,
  })
}

/**
 * The counts as they stand; nothing calls out while Focus is on. A section
 * the reader does not have is never asked about, so it costs no request.
 */
export const useSectionAttention = (): SectionAttention => {
  const { focusModeEnabled } = useFocusMode()
  const sections = useSectionFeatures()
  const { data: channels = NO_CHANNELS } = useChannels()
  const { data: attention } = useAttentionSummary()
  const commsShown = sections.enabled('comms')
  const devShown = sections.enabled('dev')
  const { data: comms } = useCommsAttentionCount(!focusModeEnabled && commsShown)
  const { data: dev } = useDevWaitingCount(!focusModeEnabled && devShown)
  return useMemo(
    () => (focusModeEnabled ? QUIET : sectionAttentionCounts(channels, attention, {
      comms: commsShown ? comms : undefined, dev: devShown ? dev : undefined,
    })),
    [attention, channels, comms, commsShown, dev, devShown, focusModeEnabled],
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
