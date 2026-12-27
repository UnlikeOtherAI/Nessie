import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { TICKET_PROGRESS_RULE } from '@nessie/schemas'
import { finalAnswerInference } from '../agentic-loop.fixture.js'
import { runCatalogMembers } from '../tool-catalog-adapter.js'
import { makeContext } from './prompt.fixture.js'
import { recordTicketProgress, ticketProgressDisposition } from './ticket-progress.js'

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
  const decide = (responseText: string, verdict: string) => ticketProgressDisposition(context, async messages => {
    assert.ok(messages.some(message => message.content?.includes(responseText)))
    return finalAnswerInference(verdict)
  }, { prompt: 'check plz', responseText, invocations: [] })
  recordTicketProgress(context, 'ticket_comment_add', { ticketId }, false)
  recordTicketProgress(context, 'ticket_comment_add', { ticketId: randomUUID() }, true)
  assert.equal(await decide('✅', ''), null)
  recordTicketProgress(context, 'ticket_read', { ticketId }, true)
  assert.deepEqual(await decide('Pořád čekám na sestavení.', '{"outcome":"progress"}'), [ticketId])
  recordTicketProgress(context, 'ticket_comment_add', { ticketId }, true)
  assert.deepEqual(await decide('yup, commnt added', '{"outcome":"progress"}'), [ticketId])
  assert.equal(await decide('¿Qué versión apruebas?', '{"outcome":"answer"}'), null)
  assert.equal(await decide('Check the logs', 'unknown'), null)
  context.ticketWorkScope = { taskId: ticketId, standing: true }
  assert.deepEqual(await decide('Comment added.', ''), [])
  context.ticketWorkSteered = true
  assert.equal(await decide('Der Grund ist die Konfiguration.', '{"outcome":"answer"}'), null)
})
