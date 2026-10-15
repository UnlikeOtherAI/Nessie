import { isProjectOwnedChannelRecord, toChannelSlug, type ProjectOwnedChannelRecord } from '@nessie/schemas'
import type { ChannelRecord } from '../../../../lib/api-client'

export type ChannelMentionTarget = {
  channel: ChannelRecord
  detail: string
  labelKey: string
  name: string
  scopedSlug: string
}

export const getChannelScopeLabel = (channel: ChannelRecord, standaloneLabel = 'Channels'): string =>
  channel.scope === 'standalone'
    ? standaloneLabel
    : `${channel.projectName} / ${channel.teamName}`

export const normalizeChannelLabel = (label: string): string => label.trim().toLowerCase()

const getScopedChannelSlug = (channel: ProjectOwnedChannelRecord): string => {
  if (channel.scope === 'standalone') {
    return channel.slug ?? toChannelSlug(channel.label)
  }
  const projectSlug = toChannelSlug(channel.projectName)
  const channelSlug = channel.slug ?? toChannelSlug(channel.label)
  return projectSlug ? `${projectSlug}/${channelSlug}` : channelSlug
}

export const buildChannelMentionTargets = (
  channels: ChannelRecord[],
  standaloneLabel = 'Channels',
): ChannelMentionTarget[] => {
  const standardChannels = channels.filter(isProjectOwnedChannelRecord).filter((channel) => channel.type !== 'dm')
  const labelCounts = standardChannels.reduce<Map<string, number>>((counts, channel) => {
    const key = normalizeChannelLabel(channel.label)
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return counts
  }, new Map())
  const scopedCounts = standardChannels.reduce<Map<string, number>>((counts, channel) => {
    const key = `${normalizeChannelLabel(channel.label)}:${getChannelScopeLabel(channel, standaloneLabel)}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return counts
  }, new Map())

  return standardChannels.map((channel) => {
    const scope = getChannelScopeLabel(channel, standaloneLabel)
    const scopedKey = `${normalizeChannelLabel(channel.label)}:${scope}`
    const duplicateLabel = (labelCounts.get(normalizeChannelLabel(channel.label)) ?? 0) > 1
    const duplicateScope = (scopedCounts.get(scopedKey) ?? 0) > 1
    const detail = duplicateScope ? `${scope} (${channel.id.slice(0, 8)})` : scope
    return {
      channel,
      detail,
      labelKey: normalizeChannelLabel(channel.label),
      name: duplicateLabel ? `${channel.label} (${detail})` : channel.label,
      scopedSlug: getScopedChannelSlug(channel),
    }
  })
}
