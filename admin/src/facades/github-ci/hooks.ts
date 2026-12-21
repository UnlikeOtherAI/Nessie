import { devSnapshot } from '../../lib/dev-snapshots'
import { useQueryClient } from '@tanstack/react-query'
import { GitHubCiConnectionSchema, GitHubCiReportSchema, type GitHubCiQuery } from '@nessie/schemas'
import { useApiQuery } from '../shared/api-hooks'
import { githubCiKeys } from './keys'

export const useGitHubCiConnection = (enabled = true) =>
  useApiQuery({
    enabled,
    path: '/api/v1/executors/dev/github-ci/connection',
    queryKey: githubCiKeys.connection,
    schema: GitHubCiConnectionSchema,
    ...devSnapshot(githubCiKeys.connection, GitHubCiConnectionSchema),
    staleTime: 30_000,
  })

const recheckConnectionOnConflict = async <T,>(
  client: ReturnType<typeof useQueryClient>,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
      void client.invalidateQueries({ queryKey: githubCiKeys.connection })
    }
    throw error
  }
}

export const useGitHubCiRepositories = (query: string, enabled: boolean) => {
  const client = useQueryClient()
  return useApiQuery({
    enabled: enabled && query.length >= 2,
    queryFn: (api) =>
      recheckConnectionOnConflict(client, () =>
        api.post<{ repositories: string[]; incomplete: boolean }>('/api/v1/executors/dev/github-ci/repositories', { query }),
      ),
    queryKey: githubCiKeys.repositories(query),
    retry: false,
    staleTime: 30_000,
  })
}

export const useGitHubCiReport = (query: GitHubCiQuery, enabled = true) => {
  const client = useQueryClient()
  return useApiQuery({
    enabled: enabled && query.repositories.length > 0,
    queryFn: (api) =>
      recheckConnectionOnConflict(client, async () =>
        GitHubCiReportSchema.parse(await api.post('/api/v1/executors/dev/github-ci/pull-requests', query)),
      ),
    queryKey: githubCiKeys.report(query.repositories, query.perRepository, query.sort),
    ...devSnapshot(githubCiKeys.report(query.repositories, query.perRepository, query.sort), GitHubCiReportSchema),
    retry: false,
    staleTime: 60_000,
  })
}
