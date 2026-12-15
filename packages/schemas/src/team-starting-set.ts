/**
 * What a team starts with, and how a screen finds each piece of it again
 * (docs/standards/team-model/family.md → "What a family starts with").
 *
 * A work team starts with what every team gets: its own project, that
 * project's default board and its `#general`. A family starts with the same
 * team, given a family shape: the family chat (that `#general`), two lists
 * ("Shopping" and "To do"), a parents' project and the family notes space.
 *
 * Every rule here is structural, never a name, because the names are ordinary
 * names a family can change. Each takes the rows a screen already reads
 * (`GET /api/v1/messaging/channels`, a project's boards, `GET /api/v1/tasks/projects`, the spaces
 * list) and the server applies the very same functions to rows it loads, so
 * a screen and the server cannot disagree about which row is which.
 */

type When = string | Date

const time = (value: When): number => (value instanceof Date ? value.getTime() : Date.parse(value))

/** Oldest first, then by id, so two rows written in the same millisecond still have one order. */
const oldest = <T extends { createdAt: When; id: string }>(rows: readonly T[]): T | null =>
  [...rows].sort((a, b) => time(a.createdAt) - time(b.createdAt) || a.id.localeCompare(b.id))[0] ?? null

const live = (row: { archivedAt?: When | null; deletedAt?: When | null }): boolean =>
  !row.archivedAt && !row.deletedAt

export type StartingSetChannel = {
  archivedAt?: When | null
  createdAt: When
  dashboardId?: string | null
  deletedAt?: When | null
  id: string
  systemChannelType?: string | null
  type: 'standard' | 'dm'
  visibility: 'public' | 'protected' | 'private'
}

/**
 * The team's main chat: its oldest live public room. It is the `#general`
 * every team is created with, and the channel team entry joins every person
 * to (`resolveTeamTarget`), so everyone in the team is in it. In a family it
 * is the family chat.
 */
export const findTeamMainChat = <T extends StartingSetChannel>(channels: readonly T[]): T | null =>
  oldest(channels.filter((channel) => live(channel)
    && channel.type === 'standard'
    && channel.visibility === 'public'
    && !channel.systemChannelType
    && !channel.dashboardId))

export type StartingSetBoard = {
  archivedAt?: When | null
  createdAt: When
  id: string
  isDefault: boolean
}

/**
 * A family's two lists among the boards of its own project. To do is the
 * project's default board, so a ticket written by anything that knows nothing
 * about boards (a helper, a trigger, an email) lands on To do. Shopping is the
 * oldest live board that is not the default.
 */
export const findTeamLists = <T extends StartingSetBoard>(
  boards: readonly T[],
): { shopping: T | null; toDo: T | null } => {
  const current = boards.filter(live)
  return {
    shopping: oldest(current.filter((board) => !board.isDefault)),
    toDo: current.find((board) => board.isDefault) ?? null,
  }
}

export type StartingSetProject = {
  archivedAt?: When | null
  createdAt: When
  deletedAt?: When | null
  id: string
  visibility?: 'public' | 'protected'
}

/**
 * The team's admin-only project (in a family, the parents' project behind the
 * Safe): its oldest live protected project other than the team's own. A
 * protected project is read in full only by its members and by the
 * organisation's owners and admins (docs/standards/team-model.md → "What a
 * person outside a project may see"), and its only members are admins.
 */
export const findTeamAdminProject = <T extends StartingSetProject>(
  projects: readonly T[],
  homeProjectId: string,
): T | null =>
  oldest(projects.filter((project) => live(project)
    && project.visibility === 'protected'
    && project.id !== homeProjectId))

export type StartingSetSpace = {
  createdAt: When
  deletedAt?: When | null
  id: string
  metadata?: Record<string, unknown> | null
  projectId: string
}

/**
 * The team's shared documents space (in a family, the family notes): the
 * documents space of the team's own project, the one
 * `ensureProjectDocumentsSpace` keeps (`metadata.projectDocuments`). Each
 * person's own notes are their personal space, which every person already has.
 */
export const findTeamNotesSpace = <T extends StartingSetSpace>(
  spaces: readonly T[],
  homeProjectId: string,
): T | null =>
  oldest(spaces.filter((space) => live(space)
    && space.projectId === homeProjectId
    && space.metadata?.projectDocuments === true))
