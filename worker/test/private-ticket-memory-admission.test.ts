import assert from 'node:assert/strict'
import test from 'node:test'
import { PRIVATE_TICKET_HISTORY_TOOL_IDS } from '../src/run/execute/run-tool-restrictions.js'
import { resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'

test('private ticket work withholds explicit conversation and memory reads before a machine is bound', () => {
  const ordinary = { clientsChannels: true, isHandoffTurn: false, todosEnabled: true, ticketWork: true }
  const confined = resolveWithheldRunToolIds({ ...ordinary, privateTicketWork: true })
  for (const name of PRIVATE_TICKET_HISTORY_TOOL_IDS) {
    assert.ok(confined.has(name), name)
    assert.ok(!resolveWithheldRunToolIds(ordinary).has(name), `ordinary shared work retains ${name}`)
  }
  assert.ok(!confined.has('web_search'))
  assert.ok(!confined.has('kb_page_read'))
})
