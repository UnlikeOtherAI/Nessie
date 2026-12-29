import type { ChannelDirectoryEntry } from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { settleDirectoryReads } from '../realtime/settle-reads'
import { channelKeys } from './keys'
import type { ChannelRecord, UserRecord } from '../../lib/api-client'

export const upsertChannel = (
  current: ChannelRecord[] | undefined,
  channel: ChannelRecord,
): ChannelRecord[] => {
  if (!current) {
    return [channel]
  }

  const existingIndex = current.findIndex((entry) => entry.id === channel.id)
  if (existingIndex === -1) {
    return [channel, ...current]
  }

  return current.map((entry) => (entry.id === channel.id ? channel : entry))
}

export const addUserChannelMembership = (
  current: UserRecord[] | undefined,
  userId: string | undefined,
  channelId: ChannelRecord['id'],
): UserRecord[] | undefined => {
  if (!current || !userId) {
    return current
  }

  return current.map((user) => (
    user.id === userId && !user.channelIds.includes(channelId)
      ? { ...user, channelIds: [...user.channelIds, channelId] }
      : user
  ))
}

/** The PATCH returns the reader's saved value. Older list/detail reads must not put the switch back. */
export const cacheSavedChannelMute = async (cache: QueryClient, channelId: string, muted: boolean) => {
  const context = readTeamContentContext()
  const lists = [channelKeys.all, channelKeys.archived]
  const detail = channelKeys.detail(channelId)
  const patch = (row: ChannelRecord) => row.id === channelId ? { ...row, muted } : row
  type Limited = Extract<ChannelDirectoryEntry, { access: 'limited' }>
  await Promise.all([...lists, detail].map((queryKey) => {
    const cached = cache.getQueryState(queryKey)
    if (!cached) return
    const applied = settleDirectoryReads(cache, [{ queryKey, exact: true }]).then(() => {
      if (!isCurrentTeamContent(context)) return
      if (queryKey === detail) {
        cache.setQueryData<ChannelRecord | Limited | null>(detail, (row) =>
          row && !('access' in row) ? patch(row) : row)
      } else {
        cache.setQueryData<ChannelRecord[]>(queryKey, (rows) => rows?.map(patch))
      }
    })
    // An initial list still needs its rows. Its first read must not block a switch in another view.
    return cached.data === undefined ? undefined : applied
  }))
}
