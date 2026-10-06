import type { CustomThemeLogo } from '@nessie/schemas'
import { useAuthedObjectUrlFromPath } from '../../lib/uploads'

export const TEAM_AVATAR_PATH = '/api/team/avatar'
export const teamAvatarPath = (teamId?: string | null): string | null => {
  if (teamId === null) return null
  return teamId ? `/api/teams/${encodeURIComponent(teamId)}/avatar` : TEAM_AVATAR_PATH
}
export type TeamAvatarSource = {
  token: string | null
  revision?: number
  imageUrl?: string
  directoryImageFirst?: boolean
  teamId?: string | null
  themeLogo?: CustomThemeLogo
  enabled?: boolean
}
/** UOA uploaded/provider images override theme defaults; generated images do not. */
export const useTeamAvatarUrl = ({ token, revision = 0, imageUrl, directoryImageFirst = false,
  teamId, themeLogo, enabled = true }: TeamAvatarSource): string | null => {
  const useDirectoryImage = !themeLogo && directoryImageFirst && Boolean(imageUrl) && revision === 0
  const path = enabled && !useDirectoryImage ? teamAvatarPath(teamId) : null
  const relayed = useAuthedObjectUrlFromPath(path && revision > 0 ? `${path}?v=${revision}` : path,
    token, undefined, Boolean(themeLogo))
  if (!enabled) return null
  if (themeLogo) return relayed ?? `data:image/png;base64,${themeLogo.data}`
  return useDirectoryImage ? imageUrl ?? relayed : relayed ?? imageUrl ?? null
}
