import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { DevTicketIsolation, Prisma, PrismaClient } from '@prisma/client'
import { createGitHubAdapter } from '../../../packages/board-source-github/src/adapter.js'
import { applyInboundItemInTransaction } from '../../../packages/team-admin/src/board-source-apply.js'
import { isolatedTicketPayload, requireIsolationDrain }
  from '../../../packages/executor-manage/src/dev-ticket-isolation.js'
import type { seedTicketWork } from './ticket-work-fixture.js'

type Start = Parameters<typeof isolatedTicketPayload>
export async function checkImportedIdentity(prisma: PrismaClient, tx: Prisma.TransactionClient,
  row: Omit<DevTicketIsolation, 'secretRef'>, seed: Awaited<ReturnType<typeof seedTicketWork>>,
  secretRef: string, binding: Start[1], payload: Start[2], create: Start[3], recovery: boolean) {
  const { organizationId, agentId, channelId, editorId } = seed
  const projectId = recovery ? row.projectId
    : (await tx.project.create({ data: { name: randomUUID(), organizationId } })).id
  const teamId = recovery ? row.teamId
    : (await tx.team.create({ data: { name: randomUUID(), projectId } })).id
  const machineId = recovery ? row.machineId : (await tx.executor.create({ data: { organizationId,
    pairingTeamId: teamId, pairingOwnerUserId: editorId, status: 'online',
    scopeKind: 'private', label: 'ordinary' } })).id
  const connection = await tx.boardSourceConnection.create({ data: { organizationId,
    ownerUserId: editorId, provider: 'github', externalAccountId: randomUUID() } })
  const container = { kind: 'repository', owner: 'fixture', repo: 'client' }
  const board = { select: { archivedAt: true } } as const
  const source = await tx.boardSource.create({ data: { organizationId, projectId, connectionId: connection.id,
    name: 'github', provider: 'github', container, containerKey: 'repo:fixture/client', createdByUserId: editorId },
    include: { board } })
  const context = { ...source, fieldMappings: [], identityByExternalUserId: new Map(),
    stateMapping: [{ externalStateId: 'open', externalStateName: 'Open', category: 'todo' as const,
      isDefaultForCategory: true }] }
  const refresh = async (number: number, repositoryId?: string) => {
    const nodeId = 'I_' + number
    const adapter = createGitHubAdapter({ clientId: 'fixture', clientSecret: 'fixture', transport: {
      json: async <T>({ url }: { url: string }): Promise<T> => {
        if (url.endsWith('/graphql')) {
          if (!repositoryId) throw new Error('temporary transport failure')
          return { data: { nodes: [{ id: nodeId, repository: { databaseId: Number(repositoryId) } }] } } as T
        }
        if (new URL(url).pathname.endsWith('/comments')) return [] as T
        return { id: number, number, node_id: nodeId, title: 'Import', body: '', state: 'open', state_reason: null,
          html_url: 'https://github.com/fixture/client/issues/' + number, assignee: null, labels: [],
          created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' } as T
      },
    } })
    const [item] = await adapter.fetchItems({ connectionId: connection.id, organizationId, ownerUserId: editorId,
      externalAccountId: connection.externalAccountId, externalTenantId: '', provider: 'github',
      credential: { accessToken: 'fixture', scopes: ['repo'] } }, container, [String(number)])
    assert.ok(item)
    const link = await tx.taskExternalLink.findUnique({ where: { sourceId_externalId: {
      sourceId: source.id, externalId: item.externalId } }, include: { task: { include: { board } } } })
    const result = await applyInboundItemInTransaction(prisma, tx, context, item, source, link)
    assert.ok('taskId' in result)
    return tx.task.findUniqueOrThrow({ where: { id: result.taskId } })
  }
  const workFor = async (taskId: string) => {
    const thread = await tx.thread.create({ data: { channelId, agentId } })
    const work = await tx.agentTicketWork.create({ data: { organizationId, projectId, agentId, taskId,
      threadId: thread.id, status: 'active' } })
    return { ...binding, ticketWorkId: work.id, executorId: machineId }
  }
  const task = await refresh(1, recovery ? undefined : row.repositoryId)
  const target = await workFor(task.id)
  const start = () => isolatedTicketPayload(tx, target, payload, create)
  const enroll = () => tx.devTicketIsolation.create({ data: { ...row, secretRef } })
  if (recovery) {
    await enroll()
    assert.equal(task.importedRepositoryId, null)
    await assert.rejects(start(), /Ticket coding access/)
    const retry = await refresh(1, row.repositoryId)
    assert.equal(retry.id, task.id)
    assert.equal(retry.importedRepositoryId, row.repositoryId)
    const issued = await start()
    await isolatedTicketPayload(tx, target, issued)
    assert.equal((await refresh(1, '99999')).importedRepositoryId, row.repositoryId)
    const unrelated = await refresh(2)
    await tx.task.update({ where: { id: unrelated.id }, data: { importedSourceId: randomUUID() } })
    assert.equal((await refresh(2, row.repositoryId)).importedRepositoryId, null)
    return
  }
  assert.equal(task.importedRepositoryId, row.repositoryId)
  const issued = await start()
  await requireIsolationDrain(tx, row)
  const writer = await tx.devTicketWriter.create({ data: { organizationId, teamId, projectId, taskId: task.id,
    id: randomUUID(), workId: target.ticketWorkId, agentId, machineId, source: 'native', requestKey: randomUUID(),
    assignmentRevision: 0, generation: 0, sessionId: randomUUID(), intent: { root: 'acme' } } })
  const refused = async (action: Promise<unknown>) => action.then(() => false, (error: unknown) => {
    assert.match(String(error), /Ticket coding access/)
    return true
  })
  const drain = await refused(requireIsolationDrain(tx, row))
  await tx.devTicketWriter.delete({ where: { id: writer.id } })
  await enroll()
  const admission = await refused(start())
  const delivery = await refused(isolatedTicketPayload(tx, target, issued))
  assert.deepEqual({ drain, admission, delivery }, { drain: true, admission: true, delivery: true })
  const ordinary = await workFor((await refresh(2, '99999')).id)
  const unrelated = await isolatedTicketPayload(tx, ordinary, payload, create)
  await isolatedTicketPayload(tx, ordinary, unrelated)
}
