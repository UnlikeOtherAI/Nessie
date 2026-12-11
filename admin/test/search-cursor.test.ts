import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import { isInvalidSearchCursor } from '../src/facades/search/hooks.js'

test('only the expired search continuation error offers a search restart', () => {
  assert.equal(
    isInvalidSearchCursor(new ApiClientError('Invalid search cursor', 'SEARCH_CURSOR_INVALID', 400)),
    true,
  )
  assert.equal(isInvalidSearchCursor(new ApiClientError('Forbidden', 'FORBIDDEN', 403)), false)
  assert.equal(isInvalidSearchCursor(new Error('Invalid search cursor')), false)
})
