import type { DeepTestClient, DeepTestFindingRow } from '@nessie/runtime'
import type { AuthorizedActionContext, DeepTestImportFindingsBodySchema } from '@nessie/schemas'
import { deepTestFindingGroup, ticketKey } from '@nessie/schemas'
import { createProjectTask } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'

import {
  DeepTestServiceError,
  requireDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import { epicTitle, findingTicketText, TICKET_PRIORITY } from './deeptest-finding-ticket.js'
import { findingLineage, isStandingFinding, mapFindingSummary, mapSeverity } from './deeptest-mapper.js'
import { loadReviewFindings, pickReview } from './deeptest-review-detail.js'
import {
  isOpenTicket,
  loadFindingStandings,
  requireReviewProject,
  resolveTrackForInvestigationId,
  type ReviewProject,
} from './deeptest-review-project.js'
import { collectOwnedInvestigationIds } from './deeptest-review-sync.js'

/** Tickets made per request, so that a review of hundreds of findings never outlasts one. */
const BATCH = 40

/** Findings read in full at the same time. */
const READ_AT_ONCE = 8

const boardPathOf = (projectId: string, boardId: string | null): string =>
  `/projects/${projectId}/board${boardId ? `?board=${boardId}` : ''}`

/** One finding by its id, when a review of this project made it and DeepTest still stands by it. */
export const readProjectFinding = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  project: ReviewProject,
  findingId: string,
): Promise<DeepTestFindingRow> => {
  const finding = await client.getFinding(ctx.deepTestCall, findingId)
  const owned = collectOwnedInvestigationIds(project.deepTestReviews)
  if (!owned.has(finding.investigation_id) || !isStandingFinding(finding)) {
    throw new DeepTestServiceError(404, 'FINDING_NOT_FOUND', 'Finding not found in this project.')
  }
  return finding
}

/** The findings named, from whichever of the project's reviews made them; the latest is asked first. */
const findFindings = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  project: ReviewProject,
  findingIds: readonly string[],
): Promise<DeepTestFindingRow[]> => {
  const wanted = [...new Set(findingIds)]
  if (wanted.length === 1) return [await readProjectFinding(client, ctx, project, wanted[0]!)]
  const found = new Map<string, DeepTestFindingRow>()
  for (const review of project.deepTestReviews) {
    if (found.size === wanted.length) break
    for (const row of await loadReviewFindings(client, ctx, review)) {
      if (wanted.includes(row.id)) found.set(row.id, row)
    }
  }
  if (found.size < wanted.length) {
    throw new DeepTestServiceError(404, 'FINDING_NOT_FOUND', 'Some of these findings are not in this project any more.')
  }
  return wanted.map((id) => found.get(id)!)
}

/** A list names findings without their evidence, and a ticket says where each problem is. */
const readInFull = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  rows: readonly DeepTestFindingRow[],
): Promise<DeepTestFindingRow[]> => {
  const full: DeepTestFindingRow[] = []
  for (let at = 0; at < rows.length; at += READ_AT_ONCE) {
    full.push(...await Promise.all(rows.slice(at, at + READ_AT_ONCE).map(async (row) =>
      row.evidence ? row : { ...row, ...await client.getFinding(ctx.deepTestCall, row.id) })))
  }
  return full
}

type ImportInput = z.infer<typeof DeepTestImportFindingsBodySchema>

type ImportRun = {
  actorContext: AuthorizedActionContext
  ctx: ResolvedDeepTestContext
  deps: DeepTestServiceDeps
  board: { id: string; epicTypeId: string | null }
  project: ReviewProject
}

const resolveBoard = async (
  deps: DeepTestServiceDeps,
  projectId: string,
  boardId: string | undefined,
  needsEpics: boolean,
): Promise<ImportRun['board']> => {
  const board = await deps.prisma.board.findFirst({
    where: { projectId, archivedAt: null, ...(boardId ? { id: boardId } : { isDefault: true }) },
    select: {
      id: true,
      managedSourceId: true,
      taskTypes: { where: { role: 'epic' }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, systemNameKey: true } },
    },
  })
  if (!board) throw new DeepTestServiceError(404, 'BOARD_NOT_FOUND', 'Board not found in this project.')
  if (board.managedSourceId) {
    throw new DeepTestServiceError(409, 'BOARD_MANAGED', 'This board’s tickets come from another service. Choose a regular board.')
  }
  const epicType = board.taskTypes.find((type) => type.systemNameKey === 'epic') ?? board.taskTypes[0]
  if (needsEpics && !epicType) {
    throw new DeepTestServiceError(409, 'EPIC_TYPE_REQUIRED', 'This board has no epic type. Add one in its settings, or import without epics.')
  }
  return { id: board.id, epicTypeId: epicType?.id ?? null }
}

/** One import of a project at a time: two at once would make a ticket, or an epic, twice. */
const lockImports = (tx: Prisma.TransactionClient, projectId: string) =>
  tx.$queryRaw`SELECT project_id FROM security_projects WHERE project_id = ${projectId}::uuid FOR UPDATE`

const createTicket = async (
  { actorContext, board, ctx, deps, project }: ImportRun,
  tx: Prisma.TransactionClient,
  input: { detail?: string; parentTaskId?: string; priority: TicketPriority; title: string; typeId?: string },
) => {
  const created = await createProjectTask(deps.prisma, {
    actorContext,
    organizationId: ctx.organizationId,
    createdByUserId: ctx.userId,
    projectId: project.id,
    boardId: board.id,
    dueDate: null,
    // A bulk import is nobody moving a card, so it hands no agent work.
    origin: { kind: 'system' },
    ...input,
  }, tx)
  if ('error' in created) {
    throw new DeepTestServiceError(409, created.error, 'The board changed while tickets were being made. Try again.')
  }
  return created
}

type TicketPriority = (typeof TICKET_PRIORITY)[keyof typeof TICKET_PRIORITY]

/** The open epic this group already goes into, or a new one as pressing as the worst it is made for. */
const ensureEpic = (run: ImportRun, groupKey: string, title: string, priority: TicketPriority) =>
  run.deps.prisma.$transaction(async (tx) => {
    await lockImports(tx, run.project.id)
    const key = `${run.board.id}|${groupKey}`
    const existing = await tx.deepTestFindingEpic.findUnique({
      where: { projectId_groupKey: { projectId: run.project.id, groupKey: key } },
      include: { task: { select: {
        archivedAt: true, boardId: true, id: true, number: true, status: true, title: true, typeId: true,
      } } },
    })
    if (existing && isOpenTicket(existing.task) && existing.task.boardId === run.board.id
      && existing.task.typeId === run.board.epicTypeId) {
      return {
        created: false, status: existing.task.status, taskId: existing.task.id, title: existing.task.title,
        key: ticketKey(run.project.abbreviation, existing.task.number) ?? '',
      }
    }
    const epic = await createTicket(run, tx, { priority, title, typeId: run.board.epicTypeId! })
    const where = { projectId: run.project.id, groupKey: key }
    await tx.deepTestFindingEpic.upsert({
      where: { projectId_groupKey: where },
      create: { ...where, organizationId: run.ctx.organizationId, taskId: epic.id },
      update: { taskId: epic.id },
    })
    return { created: true, key: epic.key ?? '', status: epic.status, taskId: epic.id, title: epic.title }
  })

/** Makes one finding's ticket, or nothing when somebody else's import got there first. */
const importOne = (run: ImportRun, finding: DeepTestFindingRow, parentTaskId: string | undefined) =>
  run.deps.prisma.$transaction(async (tx) => {
    await lockImports(tx, run.project.id)
    const lineage = findingLineage(finding)
    const existing = await tx.deepTestFindingTicket.findMany({
      where: { projectId: run.project.id, OR: [{ findingId: finding.id }, { lineage }] },
      include: { task: { select: { archivedAt: true, status: true } } },
    })
    if (existing.some((row) => row.findingId === finding.id || isOpenTicket(row.task))) return null
    const ticket = await createTicket(run, tx, {
      ...findingTicketText(run.project, finding),
      priority: TICKET_PRIORITY[mapSeverity(finding.severity)],
      ...(parentTaskId ? { parentTaskId } : {}),
    })
    await tx.deepTestFindingTicket.create({
      data: {
        projectId: run.project.id,
        organizationId: run.ctx.organizationId,
        investigationId: finding.investigation_id,
        findingId: finding.id,
        lineage,
        taskId: ticket.id,
      },
    })
    // A ticket for a finding that was put aside takes that decision back.
    await tx.deepTestIgnoredFinding.deleteMany({ where: { projectId: run.project.id, lineage } })
    return ticket
  })

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }

export const importFindings = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: ImportInput,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  const client = requireDeepTestClient(deps)
  const review = pickReview(project, input.reviewId)
  const rows = input.findingIds
    ? await findFindings(client, ctx, project, input.findingIds)
    : review ? await loadReviewFindings(client, ctx, review) : []
  const standingOf = await loadFindingStandings(deps, ctx, project)
  const trackOf = (row: DeepTestFindingRow) =>
    row.track ?? resolveTrackForInvestigationId(project.deepTestReviews, row.investigation_id)

  // One ticket for each problem.
  const problems = new Map<string, DeepTestFindingRow>()
  for (const row of rows) {
    const { decision } = standingOf(row)
    if (decision === 'ticket' || (decision === 'ignored' && !input.findingIds)) continue
    if (input.severities && !input.severities.includes(mapSeverity(row.severity))) continue
    if (input.track && trackOf(row) !== input.track) continue
    if (!problems.has(findingLineage(row))) problems.set(findingLineage(row), row)
  }
  // The worst last: a board has its newest tickets on top, and shows only so many of them.
  const pending = [...problems.values()].sort((a, b) =>
    SEVERITY_ORDER[mapSeverity(b.severity)] - SEVERITY_ORDER[mapSeverity(a.severity)])
  const batch = await readInFull(client, ctx, pending.slice(0, BATCH))

  const board = await resolveBoard(deps, project.id, input.boardId, batch.length > 0 && input.groupBy !== 'none')
  const run: ImportRun = { actorContext, board, ctx, deps, project }
  const needsRules = input.groupBy === 'rule' && batch.some((row) => !row.requirement?.title)
  const rules = needsRules ? await loadRuleTitles(client, ctx, batch) : undefined
  const groupOf = (row: DeepTestFindingRow) => {
    const summary = mapFindingSummary(row, { rules, standing: standingOf(row), track: trackOf(row) })
    return { group: deepTestFindingGroup(summary, input.groupBy), summary }
  }
  // The worst come last, so a group keeps the severity of its worst, though that is for a later batch.
  const worst = new Map(pending.map((row) => [groupOf(row).group?.key, mapSeverity(row.severity)]))
  const epics = new Map<string, Awaited<ReturnType<typeof ensureEpic>>>()
  const tickets: Array<{ findingId: string; key: string; taskId: string }> = []
  let last: { id: string; status: Parameters<NonNullable<DeepTestServiceDeps['announceTicket']>>[1] } | null = null
  for (const row of batch) {
    const { group, summary } = groupOf(row)
    if (group && !epics.has(group.key)) {
      const title = input.epicTitles?.[group.key] ?? epicTitle(summary, group)
      epics.set(group.key, await ensureEpic(run, group.key, title, TICKET_PRIORITY[worst.get(group.key)!]))
    }
    const ticket = await importOne(run, row, group ? epics.get(group.key)!.taskId : undefined)
    if (!ticket) continue
    last = ticket
    tickets.push({ findingId: row.id, key: ticket.key ?? '', taskId: ticket.id })
  }
  // Boards reload on any one ticket's change, so a batch says it once.
  if (last) await deps.announceTicket?.(last.id, last.status)
  return {
    tickets,
    epics: [...epics.values()].map(({ key, taskId, title }) => ({ key, taskId, title })),
    remaining: pending.length - batch.length,
    boardPath: boardPathOf(project.id, input.boardId ?? null),
  }
}

const loadRuleTitles = async (
  client: DeepTestClient,
  ctx: ResolvedDeepTestContext,
  rows: readonly DeepTestFindingRow[],
): Promise<Map<string, string>> => {
  const investigations = [...new Set(rows.map((row) => row.investigation_id))]
  const lists = await Promise.all(investigations.map((id) => client.listRequirements(ctx.deepTestCall, id)))
  return new Map(lists.flat().map((rule) => [rule.key, rule.title || rule.key]))
}

/** Puts findings aside, or takes that back. A finding with a ticket is left alone: its ticket is the decision. */
export const ignoreFindings = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: { findingIds: string[]; ignored: boolean },
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  const rows = await findFindings(requireDeepTestClient(deps), ctx, project, input.findingIds)
  if (!input.ignored) {
    const { count } = await deps.prisma.deepTestIgnoredFinding.deleteMany({
      where: { projectId: project.id, lineage: { in: rows.map(findingLineage) } },
    })
    return { changed: count, withTicket: 0 }
  }
  const standingOf = await loadFindingStandings(deps, ctx, project)
  const open = rows.filter((row) => standingOf(row).decision !== 'ticket')
  const { count } = await deps.prisma.deepTestIgnoredFinding.createMany({
    data: open.map((row) => ({
      projectId: project.id,
      organizationId: ctx.organizationId,
      findingId: row.id,
      lineage: findingLineage(row),
      ignoredByUserId: ctx.userId,
    })),
    skipDuplicates: true,
  })
  return { changed: count, withTicket: rows.length - open.length }
}
