import { useAuthedObjectUrlFromPath } from './useAuthedFile'
import { teamAvatarRead, teamDirectoryImageUrl, type TeamAvatarSource } from '../lib/team-avatar'

/** Shell surfaces share the public picture; uploaded/provider relay images override theme defaults. */
export const useTeamAvatarUrl = (source: TeamAvatarSource): string | null => {
  const { token, imageUrl, themeLogo, enabled = true } = source
  const read = teamAvatarRead(source)
  const relayed = useAuthedObjectUrlFromPath(read.path, token, undefined, read.overrideOnly)
  const directory = teamDirectoryImageUrl(imageUrl, source.revision)
  if (!enabled) return null
  if (themeLogo) return relayed ?? `data:image/png;base64,${themeLogo.data}`
  return read.useDirectoryImage ? directory ?? relayed : relayed ?? directory
}
