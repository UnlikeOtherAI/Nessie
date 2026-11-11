import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createBoard, findBoard, listBoards, updateBoardColumn } from '../src/board-structure.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a column move shifts its neighbours without changing categories or sibling boards', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `column-order-${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Column order', organizationId: organization.id } })
    const [board] = await listBoards(prisma, project)
    assert.ok(board)
    const sibling = await createBoard(prisma, project, { name: 'Other board' })
    assert.ok('columns' in sibling)
    const original = board.columns
    const read = async () => (await findBoard(prisma, project.id, board.id))!.columns
    const move = async (index: number, position: number) => {
      const result = await updateBoardColumn(prisma, board.id, original[index]!.id, { position })
      assert.ok('id' in result)
      return read()
    }

    assert.deepEqual((await move(0, 3)).map(column => column.id),
      [original[1]!.id, original[2]!.id, original[3]!.id, original[0]!.id])
    assert.deepEqual((await move(0, 0)).map(column => column.id), original.map(column => column.id))
    assert.deepEqual(await move(0, 0), original)
    assert.deepEqual((await move(1, 100)).map(column => column.id),
      [original[0]!.id, original[2]!.id, original[3]!.id, original[1]!.id])
    const reordered = await read()
    assert.deepEqual(reordered.map(column => column.position), [0, 1, 2, 3])
    for (const column of reordered) {
      assert.deepEqual({ ...column, position: original.find(item => item.id === column.id)!.position },
        original.find(item => item.id === column.id))
    }
    assert.deepEqual((await findBoard(prisma, project.id, sibling.id))!.columns, sibling.columns)
    assert.deepEqual(await updateBoardColumn(prisma, sibling.id, original[0]!.id, { position: 0 }),
      { error: 'COLUMN_NOT_FOUND' })
    assert.deepEqual(await read(), reordered)

    // Earlier two-request swaps could leave duplicate positions. The next
    // successful move restores one contiguous order under the project lock.
    await prisma.boardColumn.updateMany({ where: { boardId: board.id }, data: { position: 7 } })
    const repaired = await move(3, 0)
    assert.equal(repaired[0]!.id, original[3]!.id)
    assert.deepEqual(repaired.map(column => column.position), [0, 1, 2, 3])
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
