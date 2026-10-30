import type { CustomThemeLogo } from '@nessie/schemas'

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

/**
 * Which relay read a team avatar needs, whether only an uploaded/provider
 * answer from it counts, and whether the public directory image is used.
 *
 * The directory image is UOA's public URL, and a browser that once drew the
 * generated picture there keeps it for a day, upload or not. So the current
 * team (no `teamId`) asks the relay first and keeps only an uploaded/provider
 * answer, which leaves a generated picture in the one style the picker rows
 * draw. Another team's row revalidates the directory URL without credentials.
 */
export const teamAvatarRead = ({ revision = 0, imageUrl, directoryImageFirst = false, teamId, themeLogo,
  enabled = true }: Omit<TeamAvatarSource, 'token'>) => {
  const hasDirectoryImage = !themeLogo && directoryImageFirst && Boolean(imageUrl) && revision === 0
  const useDirectoryImage = hasDirectoryImage && teamId !== undefined
  const path = enabled && !useDirectoryImage ? teamAvatarPath(teamId) : null
  return {
    path: path && revision > 0 ? `${path}?v=${revision}` : path,
    overrideOnly: Boolean(themeLogo) || hasDirectoryImage,
    useDirectoryImage,
  }
}
