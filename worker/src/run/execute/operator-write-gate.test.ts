import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { blocksPrivateConversationWrite } from './private-conversation-write-gate.js'

/**
 * Operator writes after a private conversation entered the run
 * (docs/standards/disclosure-boundaries.md): every one is closed, except a new
 * project, whose only member is the person asking — their own words may go
 * into it, as into their own browser session, and nobody else's.
 */

const PERSON = 'person'

const gate = (toolName: string, authors: Array<string | null>, requesterUserId: string | null = PERSON, dm = false) => {
  const sink = createConsumedSourceSink()
  authors.forEach((author, index) =>
    sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: `private-${index}` }))
  return blocksPrivateConversationWrite({
    context: { agent: { agentKind: 'shared' }, channel: { dmKey: dm ? 'own-conversation' : null }, consumedSources: sink } as never,
    isExternal: false,
    operatorVerb: true,
    requesterUserId,
    toolName,
  })
}

test('a new project takes the person\'s own private words and nobody else\'s', () => {
  assert.equal(gate('project_create', []), false)
  assert.equal(gate('project_create', [PERSON]), false)
  assert.equal(gate('project_create', [PERSON, 'someone-else']), true)
  // A source nobody can place is nobody's own.
  assert.equal(gate('project_create', [null]), true)
  // With nobody asking there is no owner for it.
  assert.equal(gate('project_create', [PERSON], null), true)
})

test('own-trigger settings can use the live requester’s direct words, never another person’s private context', () => {
  for (const tool of ['agent_trigger_create', 'agent_trigger_update', 'agent_trigger_delete']) {
    assert.equal(gate(tool, [PERSON], PERSON, true), false)
    assert.equal(gate(tool, [PERSON, 'someone-else'], PERSON, true), true)
    assert.equal(gate(tool, [PERSON], null, true), true)
    assert.equal(gate(tool, [PERSON]), true, 'the direct-conversation arm does not widen project-channel publication')
  }
})

test('every other operator write stays closed by any private source; reads stay open', () => {
  for (const toolName of ['channel_create', 'kb_space_create', 'ticket_board_create', 'workflow_create']) {
    assert.equal(gate(toolName, [PERSON]), true, toolName)
    assert.equal(gate(toolName, []), false, `${toolName} with nothing private read`)
  }
  assert.equal(gate('project_list', [PERSON, 'someone-else']), false)
})


test('client Task reads are not publication and mutations keep the private-source gate', () => {
  const context = { agent: { agentKind: 'shared' }, consumedSources: { privateConversationSources: () => [
    { sourceChannelId: 'private-channel', sourceAuthorUserId: 'person' },
  ] } } as never
  for (const action of ['list', 'read', 'people']) assert.equal(blocksPrivateConversationWrite({
    context, isExternal: false, toolName: 'clients_tasks', args: { action },
  }), false, action)
  for (const action of ['create', 'reschedule', 'complete', 'cancel']) assert.equal(blocksPrivateConversationWrite({
    context, isExternal: false, toolName: 'clients_tasks', args: { action },
  }), true, action)
})
