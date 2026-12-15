import type { LinearBoardConfig, LinearBoardSetupRecord, PutLinearBoardConfigBody } from '@nessie/schemas'
import { projectKeys } from '../projects/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'

/** Owner-only discovery uses the source's original anchor, including from a routed board. */
export const useLinearBoardSetup = (projectId: string, sourceId: string) =>
  useApiQuery<LinearBoardSetupRecord>({
    path: `/api/v1/tasks/projects/${projectId}/sources/${sourceId}/linear-boards`,
    queryKey: projectKeys.linearBoardSetup(projectId, sourceId),
    // Discovery and authority must be current when the setup is opened.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  })

export const usePutLinearBoardSetup = (projectId: string, sourceId: string) =>
  useApiMutation({
    // A save can create boards and re-home tickets in several destination projects.
    waitForInvalidation: true,
    invalidate: [projectKeys.all, taskKeys.all],
    mutationFn: (apiClient, body: PutLinearBoardConfigBody) =>
      apiClient.put<LinearBoardConfig>(`/api/v1/tasks/projects/${projectId}/sources/${sourceId}/linear-boards`, body),
  })
