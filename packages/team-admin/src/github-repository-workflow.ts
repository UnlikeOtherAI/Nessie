import type { ContainerDescription } from '@nessie/board-sources'
import { seedStateMapping } from './board-source-mapping-defaults.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { BoardSourceStateMappingsSchema, type BoardSourceStateMapping } from '@nessie/schemas'
import { consumeBoardSourceResultAuthority, type BoardSourceResultAuthority } from './board-source-result-authority.js'
import { endStandingPoliciesForScopeInTransaction } from './standing-policy-fences.js'

type RepositorySource = {
  id: string; boardId: string | null; projectId: string; organizationId: string
  provider: string; container: unknown; stateMapping: unknown; createdByUserId: string
}
export const isGitHubRepositorySource = (source: Pick<RepositorySource, 'provider' | 'container'>): boolean =>
  source.provider === 'github' && typeof source.container === 'object' && source.container !== null
  && 'kind' in source.container && source.container.kind === 'repository'

/** Called only under the source's current authority and its project's row lock. */
export const seedGitHubRepositoryWorkflow = async (
  tx: Prisma.TransactionClient, source: RepositorySource, workflow: BoardSourceStateMapping[],
): Promise<BoardSourceStateMapping[]> => {
  await tx.boardSource.update({ where: { id: source.id },
    data: { stateMapping: workflow as unknown as Prisma.InputJsonValue } })
  if (!source.boardId) return workflow
  const board = await tx.board.findFirst({ where: { id: source.boardId, projectId: source.projectId,
    organizationId: source.organizationId, archivedAt: null },
    include: { columns: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } } })
  if (!board || board.managedSourceId) return workflow
  // A mixed board keeps its established layout and every ticket's placement.
  const otherSources = await tx.boardSource.count({ where: { boardId: board.id, id: { not: source.id } } })
  const otherTickets = await tx.task.count({ where: { projectId: source.projectId,
    ...(board.isDefault ? { OR: [{ boardId: board.id }, { boardId: null }] } : { boardId: board.id }),
    AND: [{ OR: [{ externalLink: { is: null } }, { externalLink: { is: { sourceId: { not: source.id } } } }] }] } })
  if (otherSources || otherTickets) return workflow
  const kept: string[] = []
  for (const [position, category] of (['todo', 'in_progress', 'done'] as const).entries()) {
    const states = workflow.filter(state => state.category === category)
    const data = { name: states[0]!.externalStateName, systemNameKey: null, position,
      stateBindings: states.map(state => ({ sourceId: source.id,
        externalStateId: state.externalStateId })) as Prisma.InputJsonValue }
    const existing = board.columns.find(column => column.category === category)
    const column = existing
      ? await tx.boardColumn.update({ where: { id: existing.id }, data })
      : await tx.boardColumn.create({ data: { ...data, category, boardId: board.id,
        organizationId: source.organizationId } })
    kept.push(column.id)
  }
  for (const column of board.columns.filter(column => !kept.includes(column.id))) {
    await endStandingPoliciesForScopeInTransaction(tx,
      { actor: { userId: source.createdByUserId }, columnId: column.id })
    await tx.boardColumn.delete({ where: { id: column.id } })
  }
  return workflow
}

/** Upgrade existing repository connections once, without changing their chosen write mode. */
export const initializeGitHubRepositoryWorkflow = async (
  prisma: PrismaClient,
  source: RepositorySource & {
    sourceAuthority?: BoardSourceResultAuthority
    description: ContainerDescription
  },
): Promise<BoardSourceStateMapping[]> => {
  const mapping = BoardSourceStateMappingsSchema.parse(source.stateMapping)
  if (!isGitHubRepositorySource(source) || mapping.some(state => state.externalStateId === 'open:in_progress')) {
    return mapping
  }
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${source.projectId}::uuid FOR UPDATE`
    await consumeBoardSourceResultAuthority(tx, source)
    const current = await tx.boardSource.findUniqueOrThrow({ where: { id: source.id } })
    const currentMapping = BoardSourceStateMappingsSchema.parse(current.stateMapping)
    return currentMapping.some(state => state.externalStateId === 'open:in_progress')
      ? currentMapping : seedGitHubRepositoryWorkflow(tx, current, seedStateMapping(source.description))
  })
}
