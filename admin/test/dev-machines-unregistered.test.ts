import assert from 'node:assert/strict'
import test from 'node:test'

import { labelUnregisteredDevEnvironments } from '../src/components/features/dev/machines/unregistered-environments.js'

test('labelUnregisteredDevEnvironments preserves unique labels and disambiguates duplicates', () => {
  assert.deepEqual(
    labelUnregisteredDevEnvironments([
      { instanceId: 'a', label: 'T3 Code (dictator)' },
      { instanceId: 'b', label: 'T3 Code (maxis)' },
    ]),
    [
      { instanceId: 'a', label: 'T3 Code (dictator)' },
      { instanceId: 'b', label: 'T3 Code (maxis)' },
    ],
  )

  assert.deepEqual(
    labelUnregisteredDevEnvironments([
      { instanceId: 'a', label: 'T3 Code' },
      { instanceId: 'b', label: 'T3 Code' },
    ]),
    [
      { instanceId: 'a', label: 'T3 Code (#1)' },
      { instanceId: 'b', label: 'T3 Code (#2)' },
    ],
  )
})
