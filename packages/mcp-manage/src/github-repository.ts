export type GitHubRepository = { owner: string; repository: string }

const validRepositorySegment = (value: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value)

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
