import assert from 'node:assert/strict'
import test from 'node:test'
import { CFO_BLUEPRINT } from '../src/global-agent-blueprints.js'

test('new built-in CFO agents do not receive automatic technical run caps', () => {
  assert.equal(CFO_BLUEPRINT.runLimits, undefined)
})
