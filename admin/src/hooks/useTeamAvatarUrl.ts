import { useAuthedObjectUrlStateFromPath } from './useAuthedFile'
import { useTeamDirectoryAvatar } from '../facades/team/avatar'
import { teamAvatarRead, type TeamAvatarSource } from '../lib/team-avatar'

/** Uploaded/provider pictures win; directory fallbacks are revalidated before painting. */
export const useTeamAvatarUrl = (source: TeamAvatarSource): string | null => {
  const { token, imageUrl, themeLogo, enabled = true } = source
  const read = teamAvatarRead(source)
  const relayed = useAuthedObjectUrlStateFromPath(read.path, token, undefined, read.overrideOnly)
  const directory = useTeamDirectoryAvatar(enabled && !themeLogo && !relayed.loading && !relayed.url
    ? imageUrl ?? null : null)
  if (!enabled) return null
  if (themeLogo) return relayed.url ?? `data:image/png;base64,${themeLogo.data}`
  // Never paint a stale directory image while the uploaded picture is loading.
  return relayed.url ?? directory
}
