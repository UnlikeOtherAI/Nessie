import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { LinearBoardConfig, LinearBoardSetupRecord, PutLinearBoardConfigBody } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'

/** Owner-only discovery uses the source's original anchor, including from a routed board. */
export const useLinearBoardSetup = (projectId: string, sourceId: string) => {
  const apiClient = useApiClient()
  return useQuery<LinearBoardSetupRecord>({
    queryKey: projectKeys.linearBoardSetup(projectId, sourceId),
    queryFn: () => apiClient.get(`/api/projects/${projectId}/sources/${sourceId}/linear-boards`),
    // Discovery and authority must be current when the setup is opened.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })
}

export const usePutLinearBoardSetup = (projectId: string, sourceId: string, onSaved: () => void) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: PutLinearBoardConfigBody) =>
      apiClient.put<LinearBoardConfig>(`/api/projects/${projectId}/sources/${sourceId}/linear-boards`, body),
    onSuccess: () => {
      onSaved()
      return Promise.all([
      // A save can create boards and re-home tickets in several destination projects.
      queryClient.invalidateQueries({ queryKey: projectKeys.all }),
      queryClient.invalidateQueries({ queryKey: taskKeys.all }),
      ])
    },
  })
}
