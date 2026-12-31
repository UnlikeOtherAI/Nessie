export type GitHubRepository = { owner: string; repository: string }
export type ExpectedT3Repository = GitHubRepository & { host?: string }

const validRepositorySegment = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value)
const CANONICAL_T3_REPOSITORY = /^[a-z0-9.-]+\/[^/\s]+\/[^/\s]+$/iu

/** Returns true only when `t3_project_list`'s `canonicalKey` is a well-formed `host/owner/repo`
 * for a different repository. Missing or unfamiliar keys return false so callers fall back to `projectRead`. */
export const canonicalRepositoryMismatch = (
  canonicalKey: string | null | undefined,
  expected?: ExpectedT3Repository | readonly ExpectedT3Repository[],
): boolean => {
  if (!expected || !canonicalKey) return false
  const normalized = canonicalKey.trim().toLowerCase().replace(/\.git$/u, '')
  if (!CANONICAL_T3_REPOSITORY.test(normalized)) return false
  const targets = Array.isArray(expected) ? expected : [expected]
  if (!targets.length) return false
  return !targets.some(target => {
    const host = (target.host ?? 'github.com').trim().toLowerCase()
    const repo = target.repository.toLowerCase().replace(/\.git$/u, '')
    return normalized === `${host}/${target.owner.toLowerCase()}/${repo}`
  })
}

/** A repository URL is data, not a fetch target; only canonical GitHub repos work here. */
export const parseGitHubRepository = (repositoryUrl: string | null): GitHubRepository | null => {
  if (!repositoryUrl) return null
  try {
    const url = new URL(repositoryUrl)
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null
    if (url.port || url.search || url.hash) return null
    const [owner, rawRepository, ...rest] = url.pathname.split('/').filter(Boolean)
    const repository = rawRepository?.replace(/\.git$/i, '')
    if (rest.length > 0 || !owner || !repository) return null
    if (!validRepositorySegment(owner) || !validRepositorySegment(repository)) return null
    return { owner, repository }
  } catch {
    return null
  }
}
