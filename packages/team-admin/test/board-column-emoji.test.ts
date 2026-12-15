import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { BoardColumnRecordSchema, CreateBoardColumnBodySchema, UpdateBoardColumnBodySchema } from '@nessie/schemas'
import { createBoard, createBoardColumn, listBoards, updateBoardColumn } from '../src/board-structure.js'

test('column emoji requests distinguish omission, choice and clearing', () => {
  assert.deepEqual(UpdateBoardColumnBodySchema.parse({ iconEmoji: null }), { iconEmoji: null })
  assert.deepEqual(UpdateBoardColumnBodySchema.parse({ name: 'Review' }), { name: 'Review' })
  assert.equal(CreateBoardColumnBodySchema.parse({ name: 'Review', category: 'review', iconEmoji: '👀' }).iconEmoji, '👀')
  assert.equal(UpdateBoardColumnBodySchema.safeParse({ iconEmoji: '' }).success, false)
  assert.equal(UpdateBoardColumnBodySchema.safeParse({ iconEmoji: 'x'.repeat(33) }).success, false)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('column emoji survives create, read, copy, unrelated edits and explicit clearing', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `column-emoji-${randomUUID()}` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Emoji test', organizationId: organization.id } })
    const [board] = await listBoards(prisma, project)
    assert.ok(board)
    assert.equal(board.columns[0]?.iconEmoji, null)
    const column = await createBoardColumn(prisma, { id: board.id, organizationId: organization.id }, { name: 'Review queue', category: 'review', iconEmoji: '👀' })
    assert.ok('id' in column)
    assert.equal(BoardColumnRecordSchema.parse(column).iconEmoji, '👀')
    const renamed = await updateBoardColumn(prisma, board.id, column.id, { name: 'Review queue renamed' })
    assert.ok('iconEmoji' in renamed)
    assert.equal(renamed.iconEmoji, '👀')
    const copied = await createBoard(prisma, project, { name: 'Copied', copyColumnsFromBoardId: board.id })
    assert.ok('columns' in copied)
    assert.equal(copied.columns.find((entry) => entry.name === 'Review queue renamed')?.iconEmoji, '👀')
    const cleared = await updateBoardColumn(prisma, board.id, column.id, { iconEmoji: null })
    assert.ok('iconEmoji' in cleared)
    assert.equal(cleared.iconEmoji, null)
    const listed = await listBoards(prisma, project)
    const listedColumn = listed.find((entry) => entry.id === board.id)?.columns.find((entry) => entry.id === column.id)
    assert.equal(listedColumn?.iconEmoji, null)
    assert.deepEqual(await updateBoardColumn(prisma, copied.id, column.id, { iconEmoji: '🚀' }), { error: 'COLUMN_NOT_FOUND' })
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  }
})
