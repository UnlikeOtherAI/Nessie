import { seedLocalBoardSourceAuthority } from './board-source-local-authority-fixture.js'
import type { BoardSourceAdapter, NormalisedItem } from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { managedFixture } from './linear-route-lifecycle-fixture.js'
import { refreshLinearSourceSchema } from '../src/linear-source-schema.js'
import { createBoardSourceWriteBack } from '../src/board-source-writeback.js'
import { moveProjectTaskToColumn } from '../src/project-task-move.js'

export const secret = 'managed-move-synthetic-secret'
export const states = [
  ['backlog', 'Backlog', 'todo'], ['todo', 'Todo', 'todo'], ['started', 'In Progress', 'in_progress'],
  ['review', 'In Review', 'in_progress'], ['main', 'Release', 'done'], ['demo', 'Release', 'done'],
  ['insiders', 'Insiders', 'done'], ['stable', 'Stable', 'done'],
  ['canceled', 'Canceled', 'archived'], ['duplicate', 'Duplicate', 'archived'],
] as const

export const fixture = async () => {
  const s = await managedFixture()
  await s.mutate(s.config)
  await refreshLinearSourceSchema(s.prisma, s.source.id, { fields: [], members: [], states:
    states.map(([id, name, suggestedCategory]) => ({ id, name, suggestedCategory })) })
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { authMethod: 'api_key' } })
  await s.prisma.boardSourceConnectionCredential.create({ data: { connectionId: s.connection.id,
    accessTokenCiphertext: sealSecret(secret, 'synthetic-key', 'board-source.credential') } })
  const sourceAuthority = await seedLocalBoardSourceAuthority(s.prisma, { connectionId: s.connection.id,
    projectId: s.project.id, userId: s.user.id, encryption: secret })
  const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  let fresh: NormalisedItem = { externalId: link.externalId, externalKey: link.externalKey,
    url: link.externalUrl, title: s.task.title, description: null, stateId: 'todo', stateName: 'Todo',
    priority: null, dueDate: null, assignee: null, labels: [], fields: {}, archived: false,
    providerArchived: false, externalProjectId: null, createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString() }
  const effects: string[] = []
  let beforeEffect = async () => {}
  let afterEffect = async () => {}
  const adapter = { provider: 'linear', describeContainer: async () => ({ fields: [], members: [], states:
    states.map(([id, name, suggestedCategory]) => ({ id, name, suggestedCategory })) }),
  fetchItems: async () => [fresh], applyChange: async (_ctx, _container, _issue, change, options) => {
    await beforeEffect()
    await options?.beforeEffect?.()
    effects.push(change.stateId ?? 'fields')
    const stateId = change.stateId ?? fresh.stateId
    fresh = { ...fresh, stateId, stateName: states.find(row => row[0] === stateId)![1],
      ...(change.title !== undefined ? { title: change.title } : {}),
      ...(change.description !== undefined ? { description: change.description } : {}),
      archived: stateId === 'canceled' || stateId === 'duplicate' }
    await afterEffect()
    return fresh
  } } satisfies Pick<BoardSourceAdapter, 'provider' | 'describeContainer' | 'fetchItems' | 'applyChange'>
  const writeBack = createBoardSourceWriteBack({ prisma: s.prisma, encryptionSecret: secret,
    humanAuthority: sourceAuthority.humanAuthority,
    resolveAdapter: () => adapter as BoardSourceAdapter })
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: s.user.id },
    tenant: { organizationId: s.org.id, teamId: s.team.id }, actionContext: { requestId: 'managed-move' } })
  const move = async (stateId: string, boardId = s.board.id) => {
    const column = await s.prisma.boardColumn.findFirstOrThrow({ where: { boardId,
      stateBindings: { array_contains: [{ sourceId: s.source.id, externalStateId: stateId }] } } })
    return moveProjectTaskToColumn(s.prisma, { taskId: s.task.id, organizationId: s.org.id,
      actorId: s.user.id, actorContext, columnId: column.id, origin: { kind: 'session' } }, writeBack)
  }
  return { ...s, ...sourceAuthority, effects, fresh: () => fresh,
    setFresh: (item: NormalisedItem) => { fresh = item }, move,
    beforeEffect: (callback: () => Promise<void>) => { beforeEffect = callback },
    afterEffect: (callback: () => Promise<void>) => { afterEffect = callback }, writeBack, actorContext, adapter }
}
