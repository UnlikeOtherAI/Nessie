import assert from 'node:assert/strict'
import test from 'node:test'
import { CreateBoardBodySchema, UpdateBoardBodySchema } from '@nessie/schemas'

test('board creation accepts a name and rejects the retired style option', () => {
  assert.deepEqual(CreateBoardBodySchema.parse({ name: 'Support' }), { name: 'Support' })
  for (const style of ['kanban', 'scrum']) {
    assert.equal(CreateBoardBodySchema.safeParse({ name: 'Support', style }).success, false)
    assert.equal(UpdateBoardBodySchema.safeParse({ style }).success, false)
  }
})
