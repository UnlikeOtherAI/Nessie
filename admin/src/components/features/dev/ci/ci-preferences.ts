import type { GitHubCiPullRequest, GitHubCiQuery } from '@nessie/schemas'

export type CiPreferences = GitHubCiQuery
export const DEFAULT_CI_PREFERENCES: CiPreferences = { repositories: [], perRepository: 3, sort: 'newest' }
export const ciPreferenceKey = (scope: string): string => 'nessie.github-ci.v1.' + scope

/** Repository choices are explicit; an empty list never broadens a read. */
export const readCiPreferences = (raw: string | null): CiPreferences => {
  try {
    const value: unknown = JSON.parse(raw ?? 'null')
    if (!value || typeof value !== 'object') return { ...DEFAULT_CI_PREFERENCES }
    const stored = value as Record<string, unknown>
    const repositories = Array.isArray(stored.repositories)
      ? [...new Set(stored.repositories.filter((entry): entry is string => typeof entry === 'string'
        && entry.length <= 200 && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(entry)))].slice(0, 200) : []
    return { repositories,
      perRepository: Number.isInteger(stored.perRepository) && Number(stored.perRepository) >= 1
        && Number(stored.perRepository) <= 20 ? Number(stored.perRepository) : 3,
      sort: stored.sort === 'oldest' || stored.sort === 'repository' ? stored.sort : 'newest' }
  } catch { return { ...DEFAULT_CI_PREFERENCES } }
}

export const sortCiPullRequests = (pulls: GitHubCiPullRequest[], sort: CiPreferences['sort']): GitHubCiPullRequest[] =>
  [...pulls].sort((a, b) => (sort === 'repository' ? a.repository.localeCompare(b.repository) : 0)
    || (sort === 'oldest' ? 1 : -1) * (Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
    || a.url.localeCompare(b.url))
