import type { ChannelRecord } from './api-client'

export type RepositorySetupChannel = Pick<ChannelRecord,
  'type' | 'scope' | 'projectId' | 'systemChannelType' | 'archivedAt' | 'isGroupDm'>

export const isRepositorySetupChannel = (channel: RepositorySetupChannel | null | undefined) =>
  channel?.type === 'standard' && channel.scope === 'project' && Boolean(channel.projectId)
  && !channel.systemChannelType && !channel.archivedAt && !channel.isGroupDm
