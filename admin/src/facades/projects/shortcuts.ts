import { useAuthSession } from '../../providers/auth-session-context'
import { useProjects } from './hooks'

/** Stored IDs are preferences, never an entitlement or a cached project profile. */
export const useProjectShortcuts = () => {
  const { me, token } = useAuthSession()
  const teamId = me?.context.teamId
  const ids = teamId ? me?.user.preferences?.navigationSections?.[teamId] ?? [] : []
  const { data: projects = [] } = useProjects(me?.context.allowedSections?.includes('projects') !== false && ids.some(id => id.startsWith('project:')))
  return { token, projects: ids.flatMap(id => projects.filter(project =>
    `project:${project.id}` === id && !project.archivedAt)) }
}
