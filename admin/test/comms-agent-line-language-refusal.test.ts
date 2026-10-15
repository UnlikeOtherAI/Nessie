import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import { takeOverRefusalKey } from '../src/components/features/comms/CommsAgentLine.js'

test('claim language refusals name the shared-language requirement', () => {
  assert.equal(takeOverRefusalKey(new ApiClientError(
    'private server words',
    'ASSIGNEE_LANGUAGE_REQUIRED',
    409,
  )), 'agentLine.languageRequired')
  assert.equal(takeOverRefusalKey(new TypeError('offline')), 'reader.actionError')
})
