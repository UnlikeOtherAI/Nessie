import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createBoardSource } from '../src/board-source-structure.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (t: import('node:test').TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Attachment transaction fixture' } })
  const user = await prisma.user.create({ data: { displayName: 'Local source owner' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Source project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const board = await prisma.board.create({ data: { projectId: project.id, organizationId: org.id,
    name: 'Connected work', isDefault: true, position: 0 } })
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: user.id, selectedTeamId: team.id, provider: 'linear', externalAccountId: randomUUID() } })
  const input = { projectId: project.id, organizationId: org.id, boardId: board.id,
    connectionId: connection.id, provider: 'linear' as const, container: { teamId: 'provider-team' },
    containerKey: 'provider-team', name: 'Provider board', createdByUserId: user.id, fieldTargets: {},
    description: { states: [], members: [], fields: [{ key: 'estimate', label: 'Estimate', type: 'number' as const }] } }
  return { prisma, project, input }
}

databaseTest('source insert failure rolls back its custom fields and a retry creates one mapping', async t => {
  const s = await fixture(t)
  const failure = new Error('synthetic source insert failure')
  const failing = new Proxy(s.prisma, { get(target, key) {
    if (key === '$transaction') return (action: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      target.$transaction(tx => action(new Proxy(tx, { get(client, delegate) {
        if (delegate === 'boardSource') return new Proxy(client.boardSource, { get(source, method) {
          if (method === 'create') return async () => { throw failure }
          return Reflect.get(source, method)
        } })
        return Reflect.get(client, delegate)
      } })))
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(createBoardSource(failing, s.input), error => error === failure)
  assert.equal(await s.prisma.taskFieldDefinition.count({ where: { projectId: s.project.id } }), 0)
  assert.equal(await s.prisma.boardSource.count({ where: { projectId: s.project.id } }), 0)
  const retried = await createBoardSource(s.prisma, s.input)
  assert.ok(!('error' in retried))
  const [definition] = await s.prisma.taskFieldDefinition.findMany({ where: { projectId: s.project.id } })
  assert.ok(definition)
  const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: retried.id } })
  assert.deepEqual(source.fieldMappings, [{ externalKey: 'estimate', externalLabel: 'Estimate',
    target: `field:${definition.id}` }])
})

databaseTest('concurrent source attachments reuse a single project field definition', async t => {
  const s = await fixture(t)
  const results = await Promise.all(['one', 'two'].map(containerKey => createBoardSource(s.prisma,
    { ...s.input, containerKey, container: { teamId: containerKey } })))
  const [definition] = await s.prisma.taskFieldDefinition.findMany({ where: { projectId: s.project.id } })
  assert.ok(definition)
  assert.equal(await s.prisma.taskFieldDefinition.count({ where: { projectId: s.project.id } }), 1)
  assert.equal(await s.prisma.boardSource.count({ where: { projectId: s.project.id } }), 2)
  for (const result of results) {
    assert.ok(!('error' in result))
    const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: result.id } })
    assert.deepEqual(source.fieldMappings, [{ externalKey: 'estimate', externalLabel: 'Estimate',
      target: `field:${definition.id}` }])
  }
})
