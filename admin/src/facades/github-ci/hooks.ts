import { useQuery, useQueryClient } from '@tanstack/react-query'
import { GitHubCiConnectionSchema, GitHubCiReportSchema, type GitHubCiQuery } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { githubCiKeys } from './keys'

export const useGitHubCiConnection = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ queryKey: githubCiKeys.connection, enabled,
    queryFn: async () => GitHubCiConnectionSchema.parse(await api.get('/api/dev/github-ci/connection')),
    staleTime: 30_000 })
}

export const useGitHubCiRepositories = (query: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ queryKey: githubCiKeys.repositories(query), enabled: enabled && query.length >= 2,
    queryFn: () => api.post<{ repositories: string[]; incomplete: boolean }>(
      '/api/dev/github-ci/repositories', { query }), staleTime: 30_000 })
}

export const useGitHubCiReport = (query: GitHubCiQuery, enabled = true) => {
  const api = useApiClient()
  const client = useQueryClient()
  const covered = useOverlayLayerCovered()
  return useQuery({ queryKey: githubCiKeys.report(query.repositories, query.perRepository, query.sort),
    queryFn: async () => {
      try { return GitHubCiReportSchema.parse(await api.post('/api/dev/github-ci/pull-requests', query)) }
      catch (error) {
        if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
          void client.invalidateQueries({ queryKey: githubCiKeys.connection })
        }
        throw error
      }
    },
    enabled: enabled && query.repositories.length > 0,
    staleTime: 60_000, refetchOnWindowFocus: true, retry: false })
}
