import { Sha256 } from '@aws-crypto/sha256-js'
import type { CustomThemeLogo } from '@nessie/schemas'
import { readTeamContentContext } from './team-content-context'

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

/** Shell images use the same public source, whether the team is selected or not.
 * Settings, explicit upload revisions and theme overrides still use the authenticated relay.
 */
export const teamAvatarRead = ({ revision = 0, imageUrl, directoryImageFirst = false, teamId, themeLogo,
  enabled = true }: Omit<TeamAvatarSource, 'token'>) => {
  const hasDirectoryImage = !themeLogo && directoryImageFirst && Boolean(imageUrl) && revision === 0
  const useDirectoryImage = hasDirectoryImage
  const path = enabled && !useDirectoryImage ? teamAvatarPath(teamId) : null
  return {
    path: path && revision > 0 ? `${path}?v=${revision}` : path,
    overrideOnly: Boolean(themeLogo) || hasDirectoryImage,
    useDirectoryImage,
  }
}

// UOA explicitly accepts `v` (at most 64 characters) on its public image route.
// A stable content-generation version avoids a previously cached generated picture
// without a CORS fetch or a new URL on every render. A changed provider URL or
// upload revision gets a fresh version; team switches also retire the old version.
export const teamDirectoryImageUrl = (imageUrl?: string, revision = 0): string | null => {
  if (!imageUrl) return null
  let url: URL
  try { url = new URL(imageUrl) } catch { return imageUrl }
  if (!/^\/teams\/[^/]+\/avatar$/.test(url.pathname)) return imageUrl
  const hash = new Sha256()
  hash.update(JSON.stringify([readTeamContentContext().generation, imageUrl, revision]))
  url.searchParams.set('v', Array.from(hash.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  return url.toString()
}
