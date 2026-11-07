import { useAuthSession } from '../providers/auth-session-context'
import { useProjects } from '../facades/projects/hooks'

/** Stored IDs are preferences, never an entitlement or a cached project profile. */
export const useProjectShortcuts = () => {
  const { me, token } = useAuthSession()
  const { data: projects = [] } = useProjects()
  const ids = me?.user.preferences?.navigationProjects ?? []
  return { token, projects: ids.flatMap(id => projects.filter(project => project.id === id && !project.archivedAt)) }
}
