import { useQuery, useQueryClient } from '@tanstack/react-query'
import { GitHubCiConnectionSchema, GitHubCiReportSchema, type GitHubCiQuery } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { githubCiKeys } from './keys'

export const useGitHubCiConnection = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ queryKey: githubCiKeys.connection, enabled,
    queryFn: async () => GitHubCiConnectionSchema.parse(await api.get('/api/v1/executors/dev/github-ci/connection')),
    staleTime: 30_000 })
}

export const useGitHubCiRepositories = (query: string, enabled: boolean) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useQuery({ queryKey: githubCiKeys.repositories(query), enabled: enabled && query.length >= 2,
    queryFn: async () => {
      try { return await api.post<{ repositories: string[]; incomplete: boolean }>(
        '/api/v1/executors/dev/github-ci/repositories', { query }) }
      catch (error) {
        if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
          void client.invalidateQueries({ queryKey: githubCiKeys.connection })
        }
        throw error
      }
    }, staleTime: 30_000, retry: false })
}

export const useGitHubCiReport = (query: GitHubCiQuery, enabled = true) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useQuery({ queryKey: githubCiKeys.report(query.repositories, query.perRepository, query.sort),
    queryFn: async () => {
      try { return GitHubCiReportSchema.parse(await api.post('/api/v1/executors/dev/github-ci/pull-requests', query)) }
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
