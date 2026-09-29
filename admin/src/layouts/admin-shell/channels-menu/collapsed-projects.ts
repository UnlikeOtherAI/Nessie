import type { SidebarProject } from '../types'

// Which projects the reader folded in the Channels menu. It is the closed
// ones that are remembered: a project is open until somebody closes it.

export const COLLAPSED_PROJECT_IDS_COOKIE = 'collapsedProjectIds'

export const parseCollapsedProjectIds = (value: string | null): Set<string> => {
  if (!value) return new Set()

  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}

export const retainCollapsedProjectIds = (
  collapsedProjectIds: ReadonlySet<string>,
  projects: readonly SidebarProject[],
): Set<string> => {
  const projectIds = new Set<string>(projects.map((project) => project.id))
  return new Set([...collapsedProjectIds].filter((projectId) => projectIds.has(projectId)))
}

export const serializeCollapsedProjectIds = (collapsedProjectIds: ReadonlySet<string>): string =>
  JSON.stringify([...collapsedProjectIds])

/**
 * The collapsed set with one project opened. Returns the set it was given when
 * that project is already open, so the caller can skip the state write and the
 * cookie: a new Set every render is a re-render every render.
 */
export const expandCollapsedProject = (
  collapsedProjectIds: ReadonlySet<string>,
  projectId: string,
): ReadonlySet<string> => {
  if (!collapsedProjectIds.has(projectId)) return collapsedProjectIds
  const next = new Set(collapsedProjectIds)
  next.delete(projectId)
  return next
}
