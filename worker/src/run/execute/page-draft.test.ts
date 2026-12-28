import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { PageDraftEvent } from '@nessie/schemas'
import { createPageDraftRecorder } from './page-draft.js'

const recorder = () => createPageDraftRecorder({ prisma: {} as never, runId: 'run',
  realtimeTransport: { publishDocumentEphemeral: async () => { throw new Error('nothing may be published') } } as never })
const args = '{"pageId":"p1","versionId":"v","draftRevision":0,"content":"<h1>Shop</h1>"}'

test('a turn that may not save into the page shows nothing in it and carries on', async () => {
  const drafts = recorder()
  drafts.beginInvocation('one')
  drafts.handleToolCallDelta({ id: 'call', index: 0, invocationId: 'one', text: args, toolName: 'html_file_edit' })
  let asked = 0
  drafts.bind(() => { asked += 1; throw new Error('You do not have write access to this file') })
  drafts.handleToolCallDelta({ id: 'call', index: 0, invocationId: 'one', text: ' ', toolName: 'html_file_edit' })
  drafts.handleToolCallDelta({ id: 'other', index: 1, invocationId: 'one', text: args, toolName: 'web_search' })
  drafts.settle('call')
  await drafts.close()
  assert.ok(asked <= 1)
  assert.equal(drafts.hasSaved(), false)
})

test('what a refused call wrote is kept for the page and the revision it was written for', () => {
  const drafts = recorder()
  const operations = [{ type: 'write_file' as const, path: 'content/pages/home.yaml', content: 'id: home\n' }]
  assert.equal(drafts.kept('p1', 3), null)
  drafts.keep('p1', { revision: 3, operations })
  assert.deepEqual(drafts.kept('p1', 3), operations)
  assert.equal(drafts.kept('p1', 4), null)
  assert.equal(drafts.kept('p2', 3), null)
})

/** A run whose drafts are admitted everywhere, and what everybody with the page open is told. */
const watched = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events: PageDraftEvent[] = []
  const opened: string[] = []
  const drafts = createPageDraftRecorder({
    prisma: { knowledgePageLiveDraft: {
      create: async () => ({}), deleteMany: async () => ({}), updateMany: async () => ({}),
    } } as never,
    runId: 'run',
    realtimeTransport: { publishDocumentEphemeral: async (_page: string, _organization: string, _kind: string,
      event: PageDraftEvent) => { events.push(event) } } as never,
  }, async (_context, _tool, { pageId }) => {
    opened.push(pageId)
    return { files: new Map(), organizationId: 'o' }
  })
  drafts.bind(() => ({}) as never)
  let calls = 0
  const write = async (...parts: string[]) => {
    calls += 1
    const id = `call-${calls}`
    drafts.beginInvocation(id)
    for (const text of parts) {
      drafts.handleToolCallDelta({ id, index: 0, invocationId: id, text, toolName: 'wireframe_package_edit' })
      // Opening the draft is asynchronous. Let it schedule the frame before advancing the clock.
      await setImmediate()
      t.mock.timers.tick(80)
      await setImmediate()
    }
    return id
  }
  const kinds = () => events.map((event) => event.type === 'end' ? `end ${event.saved}` : event.type)
  return { drafts, events, kinds, opened, write }
}
const PAGE = '"files":"=== content/pages/home.yaml\\nid: home\\n'

test('what a refused call drew stays until its correction is drawn, and goes with a run that brings none', async (t) => {
  const { drafts, events, kinds, write } = watched(t)
  const first = await write(`{"pageId":"p1",${PAGE}`)
  drafts.settle(first)
  await write()
  assert.deepEqual(kinds(), ['start', 'splice'], 'nothing is taken away while the correction is thought about')
  const second = await write(`{"pageId":"p1",${PAGE}`)
  assert.deepEqual(kinds(), ['start', 'splice', 'start', 'end null', 'splice'])
  assert.equal(events[3]!.draftId, events[0]!.draftId)
  drafts.settle(second)
  await drafts.close()
  assert.equal(kinds().at(-1), 'end null')
  assert.equal(events.at(-1)!.draftId, events[2]!.draftId)
})

test('two refused calls still being opened end with the run', async (t) => {
  const { drafts, kinds } = watched(t)
  drafts.beginInvocation('both')
  for (const index of [0, 1]) {
    const id = `call-${index}`
    drafts.handleToolCallDelta({ id, index, invocationId: 'both', text: `{"pageId":"p1",${PAGE}`,
      toolName: 'wireframe_package_edit' })
    drafts.settle(id)
  }
  await setImmediate()
  await drafts.close()
  assert.deepEqual(kinds().filter((kind) => kind !== 'splice').sort(), ['end null', 'end null', 'start', 'start'])
})

test('a correction saved without being drawn takes the refused drawing with it', async (t) => {
  const { drafts, kinds, write } = watched(t)
  drafts.settle(await write(`{"pageId":"p1",${PAGE}`))
  await drafts.saved('unseen', 'r2')
  assert.equal(kinds().at(-1), 'end null')
})

test('a call that names its page last is shown in the page the turn was sent from', async (t) => {
  const { drafts, kinds, opened, write } = watched(t)
  await write(`{${PAGE}`)
  assert.deepEqual(opened, [], 'no page is guessed')
  drafts.about('p1')
  await write(`{${PAGE}`, 'page: Home\\n","pageId":"p1"')
  assert.deepEqual(opened, ['p1'])
  assert.deepEqual(kinds(), ['start', 'splice', 'splice'])
  await write(`{${PAGE}`, '","pageId":"p2"', ',"revision":1')
  assert.deepEqual(kinds().slice(3), ['start', 'end null', 'splice', 'end null'], 'it was another page after all')
})
