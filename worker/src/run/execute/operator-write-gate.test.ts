import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { blocksPrivateConversationWrite } from './private-conversation-write-gate.js'

/**
 * Operator writes after a private conversation entered the run
 * (docs/standards/disclosure-boundaries/requester-authority.md): each acts
 * with the person asking's own authority, so it opens when that person can
 * read every source right now, whoever wrote them, and stays closed for
 * anybody else and for a run with nobody asking. Operator reads stay open.
 */

const PERSON = 'person'

const gate = (toolName: string, authors: Array<string | null>, requesterReadsEverySource = false, dm = false) => {
  const sink = createConsumedSourceSink()
  authors.forEach((author, index) =>
    sink.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: `private-${index}` }))
  return blocksPrivateConversationWrite({
    context: { agent: { agentKind: 'shared' }, channel: { dmKey: dm ? 'own-conversation' : null }, consumedSources: sink } as never,
    isExternal: false,
    operatorVerb: true,
    requesterReadsEverySource,
    requesterUserId: PERSON,
    toolName,
  })
}

const OPERATOR_WRITES = ['project_create', 'team_create', 'channel_create', 'kb_space_create', 'ticket_board_create',
  'ticket_board_column_create', 'ticket_label_create', 'agent_trigger_create', 'agent_trigger_update',
  'agent_trigger_delete', 'workflow_install', 'workflow_run', 'workflow_trigger_create']

test('an operator write opens when the person asking reads every source, whoever wrote them', () => {
  for (const toolName of OPERATOR_WRITES) {
    assert.equal(gate(toolName, []), false, `${toolName} with nothing private read`)
    assert.equal(gate(toolName, [PERSON, 'someone-else'], true), false, `${toolName}: the person reads both`)
    assert.equal(gate(toolName, [null], true), false, `${toolName}: an unknown author they can read`)
  }
  for (const tool of ['agent_trigger_create', 'agent_trigger_update', 'agent_trigger_delete']) {
    assert.equal(gate(tool, [PERSON], true, true), false, `${tool} in their direct conversation`)
  }
})

test('an operator write stays closed when the person asking cannot read a source, or nobody asks', () => {
  // `requesterReadsEverySource` is false for both: somebody else's words the
  // person may not read, and a schedule, trigger or replay with nobody asking.
  for (const toolName of OPERATOR_WRITES) {
    assert.equal(gate(toolName, [PERSON]), true, `${toolName}: even their own words with nobody vouching now`)
    assert.equal(gate(toolName, [PERSON, 'someone-else']), true, toolName)
  }
  assert.equal(gate('agent_trigger_create', [PERSON], false, true), true, 'the direct conversation is no exception')
})

test('operator reads stay open whatever was read', () => {
  for (const toolName of ['project_list', 'project_structure_read', 'agent_trigger_list']) {
    assert.equal(gate(toolName, [PERSON, 'someone-else']), false, toolName)
  }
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
