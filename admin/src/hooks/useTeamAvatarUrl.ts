import { useAuthedObjectUrlFromPath } from './useAuthedFile'
import { teamAvatarRead, type TeamAvatarSource } from '../lib/team-avatar'

/** UOA uploaded/provider images override theme defaults and the directory image; generated images do not. */
export const useTeamAvatarUrl = (source: TeamAvatarSource): string | null => {
  const { token, imageUrl, themeLogo, enabled = true } = source
  const read = teamAvatarRead(source)
  const relayed = useAuthedObjectUrlFromPath(read.path, token, undefined, read.overrideOnly)
  if (!enabled) return null
  if (themeLogo) return relayed ?? `data:image/png;base64,${themeLogo.data}`
  return read.useDirectoryImage ? imageUrl ?? relayed : relayed ?? imageUrl ?? null
}
