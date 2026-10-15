import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecoverablePageSave } from '../src/components/features/knowledge/recoverable-page-save'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

const page = { id: 'created-page' } as KnowledgePageRecord

test('a failed publication retries the acknowledged document without creating another version', async () => {
  const save = createRecoverablePageSave()
  let creates = 0
  let updates = 0
  const published: string[] = []
  const input = {
    editor: {}, values: { title: 'Research', body: 'Written once' }, publish: true,
    create: async () => { creates += 1; return page },
    update: async () => { updates += 1; return page },
    publishPage: async (id: string) => {
      published.push(id)
      if (published.length === 1) throw new Error('The publish response was lost')
    },
  }
  await assert.rejects(save(input))
  assert.equal(await save(input), page)
  assert.equal(creates, 1)
  assert.equal(updates, 0)
  assert.deepEqual(published, [page.id, page.id])
})

test('an edited retry updates the created document once and can save it as a draft', async () => {
  const save = createRecoverablePageSave()
  const writes: unknown[] = []
  const input = {
    editor: {}, values: { title: 'First' }, publish: true,
    create: async () => page,
    update: async (values: unknown) => { writes.push(values); return page },
    publishPage: async () => { throw new Error('Publish refused') },
  }
  await assert.rejects(save(input))
  await save({ ...input, values: { title: 'Corrected' }, publish: false })
  await save({ ...input, values: { title: 'Corrected' }, publish: false })
  assert.deepEqual(writes, [{ title: 'Corrected', pageId: page.id }])
})

test('a new editor owns a new creation, while a failed creation has no acknowledged page to reuse', async () => {
  const save = createRecoverablePageSave()
  let calls = 0
  const input = {
    editor: {}, values: { title: 'New' }, publish: false,
    create: async () => { if (++calls === 1) throw new Error('Create failed'); return page },
    update: async () => assert.fail('Unchanged content must not append a version'),
    publishPage: async () => assert.fail('Saving a draft must not publish'),
  }
  await assert.rejects(save(input))
  await save(input)
  await save({ ...input, editor: {} })
  assert.equal(calls, 3)
})

test('returning to a logical editor reuses its acknowledgement and original revision', async () => {
  const save = createRecoverablePageSave<{ id: string; revision: number }>()
  const editor = {}, otherEditor = {}
  const creates: string[] = [], revisions: number[] = []
  const input = {
    editor, values: { title: 'First' }, publish: false,
    create: async (values: { title: string }) => {
      creates.push(values.title)
      return { id: values.title, revision: 7 }
    },
    update: async (values: { pageId: string }, previous: { revision: number }) => {
      revisions.push(previous.revision)
      return { id: values.pageId, revision: previous.revision + 1 }
    },
  }
  await save(input)
  await save({ ...input, editor: otherEditor, values: { title: 'Other' } })
  await save({ ...input, values: { title: 'Newer words' } })
  await save({ ...input, values: { title: 'Newer words' } })
  assert.deepEqual(creates, ['First', 'Other'])
  assert.deepEqual(revisions, [7])
})
