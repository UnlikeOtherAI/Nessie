import type { SignedInSession } from '../contract'
import { asksAboutSafe, keepsSafeFrom } from './family-tabs'
import { readData, ReadRefusedError, rowsOf, textOf } from './read'
import { sectionAllowed, type NavigationFacts, type ShortcutProject } from './sections'

type Request = Parameters<typeof readData>[0]

const PROJECTS = '/api/v1/tasks/projects'
const CHANNELS = '/api/v1/messaging/channels'

const shortcutProjects = (value: unknown): ShortcutProject[] => rowsOf(value).flatMap(row => {
  const id = textOf(row.id)
  const name = textOf(row.name)
  return id && name ? [{
    id, name, archivedAt: textOf(row.archivedAt) || null,
    ...(typeof row.viewerCanWrite === 'boolean' ? { viewerCanWrite: row.viewerCanWrite } : {}),
    avatarAttachmentId: textOf(row.avatarAttachmentId) || null, avatarEmoji: textOf(row.avatarEmoji) || null,
  }] : []
})

/**
 * What the tabs and the creation menu need beyond `me`, or null when they need
 * nothing. Read-only projects can stay pinned without offering ticket creation.
 */
export const readNavigationFacts = async (
  app: 'nessie' | 'family', session: SignedInSession, request: Request,
): Promise<NavigationFacts | null> => {
  if (app === 'nessie') {
    return sectionAllowed(session.me, 'projects')
      ? { projects: shortcutProjects(await readData(request, PROJECTS)) } : null
  }
  if (!asksAboutSafe(session.me)) return null
  const [channels, projects] = await Promise.all([readData(request, CHANNELS), readData(request, PROJECTS)])
  return { keepsSafe: keepsSafeFrom(channels, projects) }
}

/**
 * Whether this person manages the team's people, which the server decides
 * from the team's roster. Null when it could not say; `failed` has said why.
 */
export const readManagesPeople = async (
  { me }: SignedInSession, request: Request, failed: (error: unknown) => void,
): Promise<boolean | null> => {
  try {
    await readData(request, `/api/v1/identity/team/section-access?teamId=${encodeURIComponent(me.context.teamId)}`)
    return true
  } catch (error) {
    if (error instanceof ReadRefusedError && error.status < 500) return false
    failed(error)
    return null
  }
}
