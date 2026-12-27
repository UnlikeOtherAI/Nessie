import { ApiClientError } from '@nessie/client-core'
import { useQueries, type QueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { projectKeys } from './keys'
import { projectMembersQuery, useProjects, useProjectMembers } from './hooks'

// A cached membership must not outlive a failed or in-flight entitlement check.
function currentMember(query: ReturnType<typeof useProjectMembers> | undefined, userId?: string) {
  if (!userId || !query?.isSuccess || query.isFetching || query.isPlaceholderData) return false
  return query.data.some(member => member.userId === userId)
}

/**
 * May this person change the project — rename it, manage its members, archive
 * or delete it, and change its shape (boards, columns, custom fields, sources,
 * sprints, watchers)?
 *
 * Mirrors the server's `canModifyProject` exactly: an organisation owner or
 * admin, or any member of the project, whatever their project role. Like
 * `useIsOrganizationAdmin`, this is a *render* gate, not an authorization boundary — the
 * route re-checks either way. It exists so a control is not offered to somebody
 * whose click would be refused.
 */
export const useCanModifyProject = (projectId: string | null): boolean => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const { data: projects } = useProjects()
  const { me } = useAuthSession()
  // Owners and admins change every project, so the membership read is skipped
  // for them rather than fetched and ignored.
  const membersQuery = useProjectMembers(isOrganizationAdmin ? null : projectId)
  if (!projects || projects.find((project) => project.id === projectId)?.archivedAt) return false
  if (isOrganizationAdmin) return true
  return currentMember(membersQuery, me?.user.id)
}

/** The board source picker must check membership before it offers a project. */
export function useBoardSourceProjects(open: boolean) {
  const api = useApiClient()
  const admin = useIsOrganizationAdmin()
  const { me } = useAuthSession()
  const list = useProjects(open)
  const active = open && list.isSuccess && !list.isPlaceholderData
    ? list.data.filter(project => !project.archivedAt && project.viewerCanWrite !== false) : []
  const memberships = useQueries({
    queries: admin || !me ? [] : active.map(project => projectMembersQuery(api, project.id)),
  })
  const projects = active.filter((_, index) => admin || currentMember(memberships[index], me?.user.id))
  return {
    list, projects,
    checking: memberships.some(query => query.isFetching),
    failedMemberships: memberships.filter(query => query.isError),
  }
}

/**
 * The API is the authority for changing a project. A refusal means an open
 * surface learned its cached decision has been revoked — a 404 because the
 * person is no longer a member and so can no longer see the project — so make
 * every mounted project gate re-read that decision before offering another
 * mutation.
 */
export const refreshProjectAdministrationAfterForbidden = (
  queryClient: QueryClient,
  projectId: string,
  error: unknown,
): void => {
  if (error instanceof ApiClientError && (error.status === 403 || error.status === 404)) {
    void queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) })
  }
}
