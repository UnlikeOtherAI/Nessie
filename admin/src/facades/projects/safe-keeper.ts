import { findTeamAdminProject, findTeamMainChat } from '@nessie/schemas'

import { useChannels } from '../channels/hooks'
import { useProjects } from './hooks'

/**
 * Whether the person looking is a member of their team's admin-only project
 * (in a family, the parents' project behind the Safe). `GET /api/v1/tasks/projects`
 * lists a protected project to somebody who is not an owner or admin only
 * when they are its member, so finding it there is the answer
 * (docs/standards/team-model/family.md → "What a family starts with"). Only
 * asked for a grown-up who is not a parent; a parent opens it anyway.
 */
export const useSafeKeeper = (enabled: boolean): boolean | undefined => {
  const channels = useChannels({ enabled })
  const projects = useProjects(enabled)
  if (!enabled) return false
  // Not yet an answer while either read is on its way.
  if (channels.isPending || projects.isPending) return undefined
  const homeProjectId = findTeamMainChat(channels.data ?? [])?.projectId
  return Boolean(homeProjectId && findTeamAdminProject(projects.data ?? [], homeProjectId))
}
