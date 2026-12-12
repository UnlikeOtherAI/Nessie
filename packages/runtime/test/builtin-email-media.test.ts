import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '../src/builtin-tools.js'

test('rich email agent tools describe the three Markdown forms and document sharing boundary', () => {
  for (const id of ['clients_message_prepare', 'clients_message_revise', 'clients_reply',
    'mailbox_send', 'email_send', 'email_trigger_reply']) {
    const description = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === id)?.description ?? ''
    for (const expected of ['Markdown', '![description](/api/attachments/<id>)', '#play',
      '[![description](/api/attachments/<id>)](<address>)', '[title](/documents/<spaceId>/<pageId>)']) {
      assert.ok(description.includes(expected), `${id} must explain ${expected}`)
    }
    assert.match(description, id.startsWith('clients_message_') ? /reviewer’s Send shares/u : /unshared document stops/u)
  }
  for (const id of ['gmail_draft_create', 'gmail_draft_update']) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === id)
    assert.match(JSON.stringify(definition), /plain[- ]text/iu)
  }
})
