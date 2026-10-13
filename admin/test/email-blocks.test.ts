import assert from 'node:assert/strict'
import test from 'node:test'

import {
  canDrop,
  documentText,
  duplicateBlock,
  emptyDocument,
  findBlock,
  insertBlock,
  locateBlock,
  moveBlock,
  newBlock,
  nudgeBlock,
  removeBlock,
  updateBlock,
  type EmailBlock,
  type EmailDocument,
} from '../src/components/features/comms/newsletter/email-blocks'

// docs/plans/2026-10-13-newsletter-campaigns-ui.md → "The builder".

const words = { button: 'Go', heading: 'Title', text: 'Body' }
const ids = (document: EmailDocument) => document.blocks.map((block) => block.id)
const root = { container: 'root' } as const

const three = (): { blocks: EmailBlock[]; document: EmailDocument } => {
  const blocks = [newBlock('heading', words), newBlock('text', words), newBlock('button', words)]
  let document = emptyDocument()
  blocks.forEach((block, index) => { document = insertBlock(document, block, { index, slot: root }) })
  return { blocks, document }
}

test('a block lands where it is dropped, and never a Two columns inside a Two columns', () => {
  const { blocks, document } = three()
  const columns = newBlock('columns', words)
  const withColumns = insertBlock(document, columns, { index: 1, slot: root })
  assert.deepEqual(ids(withColumns), [blocks[0]!.id, columns.id, blocks[1]!.id, blocks[2]!.id])
  const inner = newBlock('columns', words)
  assert.equal(canDrop('columns', { container: 'column', id: columns.id, side: 'left' }), false)
  assert.equal(insertBlock(withColumns, inner, { index: 0, slot: { container: 'column', id: columns.id, side: 'left' } }), withColumns)
  const image = newBlock('image', words)
  const nested = insertBlock(withColumns, image, { index: 0, slot: { container: 'column', id: columns.id, side: 'right' } })
  assert.deepEqual(locateBlock(nested, image.id), { index: 0, slot: { container: 'column', id: columns.id, side: 'right' } })
})

test('a move counts its target before the block leaves, so the gap after itself is a no-op', () => {
  const { blocks, document } = three()
  const [a, b, c] = blocks.map((block) => block.id) as [string, string, string]
  assert.deepEqual(ids(moveBlock(document, a, { index: 1, slot: root })), [a, b, c], 'onto the gap after itself')
  assert.deepEqual(ids(moveBlock(document, a, { index: 3, slot: root })), [b, c, a], 'to the end')
  assert.deepEqual(ids(moveBlock(document, c, { index: 0, slot: root })), [c, a, b], 'to the start')
  assert.deepEqual(ids(nudgeBlock(document, b, 1)), [a, c, b])
  assert.deepEqual(ids(nudgeBlock(document, b, -1)), [b, a, c])
  assert.deepEqual(ids(nudgeBlock(document, a, -1)), [a, b, c], 'the first block stays first')
})

test('a block moves into a column and out again', () => {
  const { blocks, document } = three()
  const columns = newBlock('columns', words)
  const withColumns = insertBlock(document, columns, { index: 3, slot: root })
  const text = blocks[1]!.id
  const inside = moveBlock(withColumns, text, { index: 0, slot: { container: 'column', id: columns.id, side: 'left' } })
  assert.deepEqual(ids(inside), [blocks[0]!.id, blocks[2]!.id, columns.id])
  assert.equal(locateBlock(inside, text)?.slot.container, 'column')
  const outAgain = moveBlock(inside, text, { index: 0, slot: root })
  assert.deepEqual(ids(outAgain), [text, blocks[0]!.id, blocks[2]!.id, columns.id])
  assert.equal(moveBlock(inside, columns.id, { index: 0, slot: { container: 'column', id: columns.id, side: 'right' } }), inside,
    'a Two columns cannot move into itself')
})

test('update, duplicate and remove reach a block wherever it sits', () => {
  const { blocks, document } = three()
  const heading = blocks[0]!.id
  const renamed = updateBlock(document, heading, { text: 'New title' })
  assert.equal((findBlock(renamed, heading) as { text: string }).text, 'New title')
  assert.equal(documentText(renamed), 'New title Body Go')
  const copied = duplicateBlock(renamed, heading)
  assert.equal(copied.document.blocks.length, 4)
  assert.equal(copied.document.blocks[1]?.id, copied.id)
  assert.notEqual(copied.id, heading, 'a copy has an id of its own')
  assert.equal(removeBlock(copied.document, copied.id!).blocks.length, 3)
  assert.equal(removeBlock(document, 'missing'), document, 'an unknown id changes nothing')
})
