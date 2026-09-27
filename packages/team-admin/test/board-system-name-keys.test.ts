import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BoardRecordSchema } from '@nessie/schemas'

import { createBoard, listBoards, updateBoard, updateBoardColumn } from '../src/index.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('only built-in board labels keep a system key, and renaming clears it permanently', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { displayName: 'Board labels', email: `${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `board-labels-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })

  try {
    const [defaultBoard] = await listBoards(prisma, { id: project.id, organizationId: organization.id })
    assert.ok(defaultBoard)
    assert.equal(BoardRecordSchema.parse(defaultBoard).systemNameKey, 'main')
    assert.deepEqual(defaultBoard.columns.map((column) => column.systemNameKey), [
      'todo', 'in_progress', 'review', 'done',
    ])

    const renamedBoard = await updateBoard(prisma, project.id, defaultBoard.id, { name: 'Sprints' })
    assert.ok('columns' in renamedBoard)
    assert.equal(renamedBoard.systemNameKey, null)
    assert.equal(renamedBoard.name, 'Sprints')

    const renamedColumn = await updateBoardColumn(prisma, defaultBoard.id, defaultBoard.columns[0]!.id, {
      name: 'Queue',
    })
    assert.ok('stateBindings' in renamedColumn)
    assert.equal(renamedColumn.systemNameKey, null)
    assert.equal(renamedColumn.name, 'Queue')

    const customBoard = await createBoard(prisma, { id: project.id, organizationId: organization.id }, {
      name: 'To do',
      createdByUserId: user.id,
    })
    assert.ok('columns' in customBoard)
    assert.equal(customBoard.systemNameKey, null)
    assert.deepEqual(customBoard.columns.map((column) => column.systemNameKey), [
      'todo', 'in_progress', 'review', 'done',
    ])

    const returnedToDefaultText = await updateBoardColumn(prisma, defaultBoard.id, defaultBoard.columns[0]!.id, {
      name: 'To do',
    })
    assert.ok('stateBindings' in returnedToDefaultText)
    assert.equal(returnedToDefaultText.systemNameKey, null)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
