import { useAuthSession } from '../../providers/auth-session-context'
import { useProjects } from './hooks'

/** Stored IDs are preferences, never an entitlement or a cached project profile. */
export const useProjectShortcuts = () => {
  const { me, token } = useAuthSession()
  const { data: projects = [] } = useProjects()
  const teamId = me?.context.teamId
  const ids = teamId ? me?.user.preferences?.navigationProjects?.[teamId] ?? [] : []
  return { token, projects: ids.flatMap(id => projects.filter(project => project.id === id && !project.archivedAt)) }
}
