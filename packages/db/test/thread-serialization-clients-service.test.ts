import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_PURPOSE } from '@nessie/schemas'

import { purposeDrainsAlone } from '../src/thread-serialization.js'

// A customer service run acts under its service's saved authority on one
// request's typed fields (docs/standards/clients-services.md), so a pended one
// is never folded into another row's identity or prompt.

test('a customer service run drains alone, as a customer reply wake does', () => {
  assert.equal(CLIENTS_SERVICE_PURPOSE, 'clients.service')
  assert.equal(purposeDrainsAlone(CLIENTS_SERVICE_PURPOSE), true)
  assert.equal(purposeDrainsAlone(CLIENTS_REPLY_PURPOSE), true)
})
