import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ProjectDirectoryEntrySchema,
  ProjectRecordSchema,
  TeamDirectoryRecordSchema,
  type ProjectDirectoryDisplayEntry,
} from '@nessie/schemas'
import type { ApiClient, ProjectMemberRecord, ProjectRecord, TeamRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { channelKeys } from '../channels/keys'
import { refreshDirectoryRecord } from '../navigation-directory/refresh'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { teamKeys } from '../team/keys'
import { projectKeys } from './keys'

/** `exact: true` avoids refetching the avatar-revision counter nested under `teamKeys.all`. */
export const TEAM_DIRECTORY_INVALIDATION = { queryKey: teamKeys.all, exact: true } as const

export const useProjects = (enabled = true) =>
  useApiQuery<ProjectRecord[]>({
    enabled,
    queryFn: (api) => api.get('/api/v1/tasks/projects', ProjectRecordSchema.array()),
    queryKey: projectKeys.all,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
  })

export const useIsProjectArchived = (projectId: string | null | undefined): boolean => {
  const { data: projects } = useProjects(Boolean(projectId))
  return Boolean(projects?.find((project) => project.id === projectId)?.archivedAt)
}

export const useProjectDirectory = () => usePagedList<ProjectDirectoryDisplayEntry>({
  preferenceKey: 'projects',
  queryKey: projectKeys.directory,
  path: '/api/v1/tasks/projects/directory',
  schema: ProjectDirectoryEntrySchema.array(),
})

export const projectMembersQuery = (api: ApiClient, projectId: string | null) => ({
  enabled: Boolean(projectId),
  queryFn: () => api.get<ProjectMemberRecord[]>(`/api/v1/tasks/projects/${projectId}/members`),
  queryKey: projectKeys.members(projectId),
  refetchOnMount: 'always' as const,
  refetchOnWindowFocus: 'always' as const,
})

export const useProjectMembers = (projectId: string | null) =>
  useQuery(projectMembersQuery(useApiClient(), projectId))

export const useTeams = () =>
  useApiQuery<TeamRecord[]>({
    queryFn: (api) => api.get('/api/v1/identity/teams', TeamDirectoryRecordSchema.array()),
    queryKey: teamKeys.all,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
  })

export const useSessionTeam = (): Pick<TeamRecord, 'id' | 'name'> | null => {
  const { me } = useAuthSession()
  const teams = useTeams()
  const teamId = me?.context.teamId
  const team = teams.data?.find((entry) => entry.id === teamId)
  return useMemo(() => (team ? { id: team.id, name: team.name } : null), [team])
}

export const useTeamMemberCounts = () => {
  const apiClient = useApiClient()
  return useQuery({
    queryKey: teamKeys.memberCounts,
    queryFn: () => apiClient.get('/api/v1/identity/teams?memberCounts=true', TeamDirectoryRecordSchema.array()),
    select: (teams) => new Map(teams.map((team) => [team.id as string, team.memberCount])),
    staleTime: 60_000,
  })
}

export const useRenameTeam = () =>
  useApiMutation({
    mutationFn: (api, { name, slug, teamId }: { name: string; slug?: string; teamId: string }) =>
      api.patch<{ id: string; name: string; slug?: string }>(
        `/api/v1/identity/teams/${teamId}`,
        { name, ...(slug === undefined ? {} : { slug }) },
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries(TEAM_DIRECTORY_INVALIDATION)
    },
  })

export const useCreateProject = () => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn: (api, input: { abbreviation?: string; name: string; teamId: string; visibility?: 'protected' | 'public' }) =>
      api.post<ProjectRecord>('/api/v1/tasks/projects', input, undefined, ProjectRecordSchema),
    onSuccess: (project, _v, { queryClient }) =>
      refreshDirectoryRecord(queryClient, apiClient, { kind: 'project', id: project.id }).catch(() => undefined),
  })
}

export const useCreateTeam = () =>
  useApiMutation({
    mutationFn: (api, input: { name: string; projectId: string }) =>
      api.post('/api/v1/identity/teams', input, undefined, TeamDirectoryRecordSchema),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries(TEAM_DIRECTORY_INVALIDATION)
    },
  })

/** Updates the call-link provider a team uses when a person presses Call. */
export const useUpdateTeamCallProvider = () =>
  useApiMutation({
    mutationFn: (api, input: { callProvider: TeamRecord['callProvider']; teamId: string }) =>
      api.patch<Pick<TeamRecord, 'callProvider' | 'id'>>(
        `/api/v1/identity/teams/${input.teamId}/settings`,
        { callProvider: input.callProvider },
      ),
    onSuccess: (updated, _v, { queryClient }) => {
      queryClient.setQueryData<TeamRecord[]>(teamKeys.all, (teams) =>
        teams?.map((team) => (team.id === updated.id ? { ...team, callProvider: updated.callProvider } : team)),
      )
      void queryClient.invalidateQueries(TEAM_DIRECTORY_INVALIDATION)
    },
  })

export const useUpdateProject = () => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn: (
      api,
      { projectId, ...fields }: {
        abbreviation?: string
        avatarAttachmentId?: string | null
        avatarEmoji?: string | null
        description?: string | null
        name?: string
        projectId: string
        visibility?: 'public' | 'protected'
      },
    ) =>
      api.patch<ProjectRecord>(
        `/api/v1/tasks/projects/${projectId}`,
        Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
        undefined,
        ProjectRecordSchema,
      ),
    onSuccess: (updated, _v, { queryClient }) =>
      refreshDirectoryRecord(queryClient, apiClient, { kind: 'project', id: updated.id }).catch(() => undefined),
  })
}

export const useDeleteProject = () =>
  useApiMutation({
    invalidate: [projectKeys.all, channelKeys.all],
    mutationFn: (api, projectId: string) => api.delete<{ ok: true }>(`/api/v1/tasks/projects/${projectId}`),
  })

export const useAddProjectMember = () =>
  useApiMutation({
    mutationFn: (api, input: { projectId: string; userId: string; role?: string }) =>
      api.post<{ ok: true }>(`/api/v1/tasks/projects/${input.projectId}/members`, {
        userId: input.userId,
        role: input.role,
      }),
    invalidate: (_d, input) => [projectKeys.all, projectKeys.members(input.projectId)],
  })

export const useRemoveProjectMember = () =>
  useApiMutation({
    mutationFn: (api, input: { projectId: string; userId: string }) =>
      api.delete<{ ok: true }>(`/api/v1/tasks/projects/${input.projectId}/members/${input.userId}`),
    invalidate: (_d, input) => [projectKeys.all, projectKeys.members(input.projectId)],
  })

export const useSetProjectArchived = () =>
  useApiMutation({
    mutationFn: (api, { projectId, archived }: { projectId: string; archived: boolean }) =>
      api.post<ProjectRecord>(
        `/api/v1/tasks/projects/${projectId}/${archived ? 'archive' : 'restore'}`,
        {},
        undefined,
        ProjectRecordSchema,
      ),
    onSuccess: (updated, { projectId }, { queryClient }) => {
      // The write has committed. Keep the viewer's existing team and sharing
      // details, even if the following directory refresh fails or stalls.
      if (updated.id === projectId && updated.archivedAt !== undefined) {
        queryClient.setQueryData<ProjectRecord[]>(projectKeys.all, (projects) => projects?.map((row) =>
          row.id === projectId ? {
            ...row,
            archivedAt: updated.archivedAt,
            viewerCanWrite: updated.viewerCanWrite ?? (!updated.archivedAt && row.viewerCanManageArchive === true),
          } : row))
      }
      void queryClient.invalidateQueries()
    },
  })
