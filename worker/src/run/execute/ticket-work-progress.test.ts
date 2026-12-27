import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { TICKET_PROGRESS_RULE } from '@nessie/schemas'
import { runCatalogMembers } from '../tool-catalog-adapter.js'
import { makeContext } from './prompt.fixture.js'
import { changedChatTickets, recordTicketProgress, ticketProgressDisposition } from './ticket-progress.js'

test('the Projects guide is available with ticket operations to any agent', () => {
  const catalog = runCatalogMembers({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.id === 'ticket_comment_add'),
    mcpToolset: { entries: [] } as never, executorDescriptors: [] })
  assert.ok(catalog.guides.some(guide => guide.entries.some(entry => entry.guide?.includes(TICKET_PROGRESS_RULE))))
})

test('only successful operations on admitted tickets qualify, and the model decides ambiguous replies', async () => {
  const context = makeContext('QA', randomUUID())
  const ticketId = randomUUID()
  context.progressTickets = new Map([[ticketId, { projectId: randomUUID(), changed: false }]])
  let calls = 0
  const decide = (responseText: string, choice: string, probability = 0.99) =>
    ticketProgressDisposition(context, async ({ state }) => {
      calls++
      assert.equal(state.response, responseText)
      return { delivery: { type: 'choice', choice, probabilities: { [choice]: probability } } }
    }, { prompt: 'check plz', responseText })
  recordTicketProgress(context, 'ticket_comment_add', { ticketId }, false)
  recordTicketProgress(context, 'ticket_comment_add', { ticketId: randomUUID() }, true)
  assert.equal(await decide('✅', ''), null)
  recordTicketProgress(context, 'ticket_read', { ticketId }, true)
  assert.deepEqual(await decide('Pořád čekám na sestavení.', 'progress'), [ticketId])
  recordTicketProgress(context, 'ticket_comment_add', { ticketId }, true)
  assert.deepEqual(await decide('yup, commnt added', 'progress'), [ticketId])
  assert.equal(await decide('¿Qué versión apruebas?', 'answer'), null)
  assert.deepEqual(changedChatTickets(context), [ticketId])
  assert.equal(await decide('Check the logs', 'progress', 0.6), null)
  assert.equal(await ticketProgressDisposition(context, null, { prompt: 'Why?', responseText: 'A failing test.' }), null)
  calls = 0
  assert.deepEqual(await decide('✅', ''), [ticketId])
  context.ticketWorkScope = { taskId: ticketId, standing: true }
  assert.deepEqual(await decide('Comment added.', ''), [])
  assert.equal(calls, 0, 'neither a quiet finish nor recorded background progress needs a classifier')
  context.ticketWorkSteered = true
  assert.equal(await decide('Der Grund ist die Konfiguration.', 'answer'), null)
})
