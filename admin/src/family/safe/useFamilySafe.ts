import { useMemo } from 'react'
import { findTeamAdminProject, findTeamMainChat } from '@nessie/schemas'

import { useChannels } from '../../facades/channels/hooks'
import { useProjects } from '../../facades/projects/hooks'
import { useSecrets } from '../../facades/secrets/hooks'
import { safeLogins } from './safe-model'

export type { SafeLogin } from './safe-model'

/**
 * The parents' project behind the Safe, found as the starting set says
 * (docs/standards/team-model/family.md → "What a family starts with"): the
 * family chat (`GET /api/v1/messaging/channels`, `findTeamMainChat`) names the family's own
 * project, and `findTeamAdminProject` picks the parents' project among the
 * projects this person may open (`GET /api/v1/tasks/projects`). A parent may open every
 * project of the family; anybody else lists only the projects they are a
 * member of, so a grown-up a parent has not added finds no Safe at all.
 */
export const useSafeProject = () => {
  const channels = useChannels()
  const projects = useProjects()
  const familyProjectId = findTeamMainChat(channels.data ?? [])?.projectId ?? undefined
  const adminProject = familyProjectId ? findTeamAdminProject(projects.data ?? [], familyProjectId) : null
  return {
    adminProject,
    isError: channels.isError || projects.isError,
    isPending: channels.isPending || projects.isPending,
    refetch: () => {
      void channels.refetch()
      void projects.refetch()
    },
  }
}

export const useSafeLogins = (projectId: string | undefined) => {
  const secrets = useSecrets(Boolean(projectId))
  const logins = useMemo(() => (projectId ? safeLogins(secrets.data ?? [], projectId) : []), [projectId, secrets.data])
  return { isError: secrets.isError, isPending: secrets.isPending, logins, refetch: secrets.refetch }
}
