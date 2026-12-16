import type { Prisma, PrismaClient } from '@prisma/client'
import { ensureProjectDocumentsSpaceInTransaction } from '@nessie/knowledge'
import {
  findTeamAdminProject,
  findTeamLists,
  findTeamMainChat,
  findTeamNotesSpace,
  type TeamInterface,
} from '@nessie/schemas'

import { createBoardInTransaction, DEFAULT_BOARD_COLUMNS, lockBoardProject, seedDefaultBoard } from './board-structure.js'
import { createProjectInTransaction } from './project-structure.js'
import { endStandingPoliciesForScopeInTransaction } from './standing-policy-fences.js'
import { writeTeamInterface } from './team-interface.js'
import { STARTING_SET_WORDS, startingSetLanguage, type StartingSetWords } from './team-starting-set-words.js'

/**
 * What a team starts with, chosen by its interface when it is created
 * (docs/standards/team-model/family.md → "What a family starts with").
 *
 * A work team's starting set is exactly what `createTeamEnvironmentInTransaction`
 * gives every team: its own project, that project's default board and its
 * `#general`. A family's is that same team given a family shape:
 *
 * - the family chat: the team's `#general` under the family's name;
 * - two lists: the project's default board as "To do" (to do, done) and a
 *   "Shopping" board (to get, got);
 * - a parents' project: protected, its members the team's admins;
 * - the family notes: the documents space of the team's own project.
 *
 * Each item is found again by the structural rules in `@nessie/schemas`
 * (`team-starting-set.ts`), which screens use on the rows they already read,
 * and is created only when that rule finds nothing. So this runs inside the
 * transaction that creates the team, and again, safely, on a team that has
 * part of it: whatever is missing is made, nothing is made twice, and nothing
 * a family has changed is touched.
 */

type Db = Prisma.TransactionClient

export type StartingSetInput = {
  teamId: string
  teamInterface: TeamInterface
  /** Who the items are created for: the team's creator. */
  creatorUserId: string
  /** The creator's language. English or Czech names; any other language is English. */
  language?: string | null
  /** The family's own name, for the family chat. */
  familyName?: string | null
}

const loadTeam = async (tx: Db, teamId: string) => {
  const team = await tx.team.findUnique({
    where: { id: teamId },
    select: { id: true, projectId: true, project: { select: { organizationId: true } } },
  })
  if (!team) throw new Error(`Team ${teamId} does not exist.`)
  return { id: team.id, home: { id: team.projectId, organizationId: team.project.organizationId } }
}

const ensureFamilyChat = async (
  tx: Db,
  team: Awaited<ReturnType<typeof loadTeam>>,
  name: string,
): Promise<void> => {
  const channels = await tx.channel.findMany({
    where: { teamId: team.id, deletedAt: null },
    select: {
      archivedAt: true, createdAt: true, dashboardId: true, id: true,
      systemChannelType: true, topic: true, type: true, visibility: true,
    },
  })
  const main = findTeamMainChat(channels)
  // Participation locks the channel before its message trigger locks the project.
  // Reserve a chat we will rename first, then avoid a SHARE -> UPDATE upgrade
  // from the channel trigger when we repair the boards.
  if (main?.topic === null) {
    await tx.$queryRaw`SELECT id FROM channels WHERE id = ${main.id}::uuid FOR UPDATE`
  }
  await lockBoardProject(tx, team.home.id)
  // A chat's own name is free text in any language, so it is the room's
  // topic; its label stays the slug every room is addressed by.
  if (main) {
    if (main.topic === null) await tx.channel.updateMany({ where: { id: main.id, topic: null }, data: { topic: name } })
    return
  }
  await tx.channel.create({
    data: {
      label: 'general', slug: 'general', topic: name, visibility: 'public',
      organizationId: team.home.organizationId, projectId: team.home.id, teamId: team.id,
    },
  })
}

const SEEDED_COLUMN_KEYS = DEFAULT_BOARD_COLUMNS.map((column) => column.systemNameKey).join()

/**
 * The project's default board as To do: renamed and reduced to two columns,
 * only while it is still exactly as it was seeded and holds no ticket.
 */
const shapeToDoList = async (
  tx: Db,
  board: { id: string; projectId: string; systemNameKey: string | null;
    columns: { id: string; systemNameKey: string | null }[] },
  words: StartingSetWords,
): Promise<void> => {
  const keys = board.columns.map((column) => column.systemNameKey).join()
  if (board.systemNameKey !== 'main' || keys !== SEEDED_COLUMN_KEYS) return
  const tickets = await tx.task.count({
    where: { projectId: board.projectId, OR: [{ boardId: board.id }, { boardId: null }] },
  })
  if (tickets > 0) return
  await tx.board.update({ where: { id: board.id }, data: { name: words.toDo, systemNameKey: null } })
  for (const column of board.columns) {
    if (column.systemNameKey === 'todo' || column.systemNameKey === 'done') {
      const toDo = column.systemNameKey === 'todo'
      await tx.boardColumn.update({
        where: { id: column.id },
        data: { name: toDo ? words.toDoColumn : words.done, position: toDo ? 0 : 1, systemNameKey: null },
      })
    } else {
      await endStandingPoliciesForScopeInTransaction(tx, { columnId: column.id })
      await tx.boardColumn.delete({ where: { id: column.id } })
    }
  }
}

const listBoards = (tx: Db, projectId: string) => tx.board.findMany({
  where: { projectId },
  select: {
    archivedAt: true, createdAt: true, id: true, isDefault: true, projectId: true, systemNameKey: true,
    columns: { orderBy: { position: 'asc' }, select: { id: true, systemNameKey: true } },
  },
})

const ensureFamilyLists = async (
  tx: Db,
  home: { id: string; organizationId: string },
  words: StartingSetWords,
  creatorUserId: string,
): Promise<void> => {
  await seedDefaultBoard(tx, home)
  const { shopping, toDo } = findTeamLists(await listBoards(tx, home.id))
  if (toDo) await shapeToDoList(tx, toDo, words)
  if (shopping) return
  await createBoardInTransaction(tx, home, {
    name: words.shopping,
    createdByUserId: creatorUserId,
    columns: [
      { name: words.toGet, category: 'todo' },
      { name: words.got, category: 'done' },
    ],
  })
}

const ensureParentsProject = async (
  tx: Db,
  team: Awaited<ReturnType<typeof loadTeam>>,
  words: StartingSetWords,
  creatorUserId: string,
): Promise<void> => {
  const projects = await tx.project.findMany({
    where: { teamId: team.id },
    select: { archivedAt: true, createdAt: true, deletedAt: true, id: true, visibility: true },
  })
  if (findTeamAdminProject(projects, team.home.id)) return
  const admins = await tx.teamMember.findMany({
    where: { teamId: team.id, role: { in: ['owner', 'admin'] } },
    orderBy: { createdAt: 'asc' },
    select: { userId: true },
  })
  await createProjectInTransaction(tx, {
    name: words.parents,
    organizationId: team.home.organizationId,
    teamId: team.id,
    visibility: 'protected',
    memberUserIds: [...new Set([creatorUserId, ...admins.map((admin) => admin.userId)])],
    // Its own `#general` would be a second public room in the team, beside
    // the family chat; the Safe is documents and logins, not a chat.
    withGeneralChannel: false,
  })
}

/** Make whatever of the team's starting set is missing, inside the caller's transaction. */
export const ensureTeamStartingSetInTransaction = async (tx: Db, input: StartingSetInput): Promise<void> => {
  // A work team's set is what every team is created with; nothing to add.
  if (input.teamInterface !== 'family') return
  const words = STARTING_SET_WORDS[startingSetLanguage(input.language)]
  const team = await loadTeam(tx, input.teamId)
  await ensureFamilyChat(tx, team, input.familyName?.trim() || words.family)
  await ensureFamilyLists(tx, team.home, words, input.creatorUserId)
  await ensureParentsProject(tx, team, words, input.creatorUserId)
  await ensureProjectDocumentsSpaceInTransaction(tx, {
    organizationId: team.home.organizationId,
    projectId: team.home.id,
    actorId: input.creatorUserId,
    name: words.notes,
  })
}

/**
 * Give a team its interface and that interface's starting set, in one
 * transaction: where a team created as a family becomes one
 * (`applyProvisionedTeamInterface` in the API) and the local
 * `team:interface --set` command.
 */
export const applyTeamInterface = async (
  tx: Db,
  input: Omit<StartingSetInput, 'creatorUserId'> & { updatedByUserId: string },
): Promise<void> => {
  await writeTeamInterface(tx, {
    teamId: input.teamId, interface: input.teamInterface, updatedByUserId: input.updatedByUserId,
  })
  await ensureTeamStartingSetInTransaction(tx, { ...input, creatorUserId: input.updatedByUserId })
}

export type TeamStartingSet = {
  homeProjectId: string
  mainChatId: string | null
  toDoBoardId: string | null
  shoppingBoardId: string | null
  adminProjectId: string | null
  notesSpaceId: string | null
}

/** The team's starting set as it stands, found by the same rules every screen uses. */
export const readTeamStartingSet = async (
  db: Pick<PrismaClient, 'board' | 'channel' | 'knowledgeSpace' | 'project' | 'team'> | Db,
  teamId: string,
): Promise<TeamStartingSet | null> => {
  const team = await db.team.findUnique({ where: { id: teamId }, select: { projectId: true } })
  if (!team) return null
  const [channels, boards, projects, spaces] = await Promise.all([
    db.channel.findMany({
      where: { teamId, deletedAt: null },
      select: { archivedAt: true, createdAt: true, dashboardId: true, id: true,
        systemChannelType: true, type: true, visibility: true },
    }),
    db.board.findMany({
      where: { projectId: team.projectId },
      select: { archivedAt: true, createdAt: true, id: true, isDefault: true },
    }),
    db.project.findMany({
      where: { teamId },
      select: { archivedAt: true, createdAt: true, deletedAt: true, id: true, visibility: true },
    }),
    db.knowledgeSpace.findMany({
      where: { projectId: team.projectId, deletedAt: null },
      select: { createdAt: true, id: true, metadata: true, projectId: true },
    }),
  ])
  const lists = findTeamLists(boards)
  return {
    homeProjectId: team.projectId,
    mainChatId: findTeamMainChat(channels)?.id ?? null,
    toDoBoardId: lists.toDo?.id ?? null,
    shoppingBoardId: lists.shopping?.id ?? null,
    adminProjectId: findTeamAdminProject(projects, team.projectId)?.id ?? null,
    notesSpaceId: findTeamNotesSpace(spaces.map((space) => ({
      ...space, metadata: space.metadata as Record<string, unknown> | null,
    })), team.projectId)?.id ?? null,
  }
}
