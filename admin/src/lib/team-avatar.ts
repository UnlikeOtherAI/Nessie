import { Sha256 } from '@aws-crypto/sha256-js'
import type { CustomThemeLogo } from '@nessie/schemas'
import { readTeamContentContext } from './team-content-context'

// Legacy sessions may lack a provider version. Refresh those once per document,
// never per team switch; the context generation includes the document UUID.
const legacyImageVersion = readTeamContentContext().generation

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
// The rollout marker retires images cached under UOA’s former domain-lifecycle
// gate. Preserve the provider’s content version and explicit upload revisions;
// switching teams or reloading must not create another image address.
export const teamDirectoryImageUrl = (imageUrl?: string, revision = 0): string | null => {
  if (!imageUrl) return null
  let url: URL
  try { url = new URL(imageUrl) } catch { return imageUrl }
  if (!/^\/teams\/[^/]+\/avatar$/.test(url.pathname)) return imageUrl
  const hash = new Sha256()
  hash.update(JSON.stringify(['team-lifecycle-v2', imageUrl, revision, url.searchParams.get('v') ? null : legacyImageVersion]))
  url.searchParams.set('v', Array.from(hash.digestSync(), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  return url.toString()
}
