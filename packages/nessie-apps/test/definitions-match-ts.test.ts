import assert from 'node:assert/strict'
import test from 'node:test'

import { API_APP_DEFINITIONS } from '@nessie/api-apps'

import { apiDefinition, MANIFEST } from './definitions.js'

/**
 * One-time proof for moving the API app definitions from TypeScript modules to
 * manifest files: every parsed file equals what its module produced. Removed
 * together with the modules once it has passed.
 */
test('every API app file parses to exactly the definition its TypeScript module produced', () => {
  const fromFiles = MANIFEST.entries.filter((entry) => entry.kind === 'api').map((entry) => entry.slug).sort()
  assert.deepEqual(fromFiles, API_APP_DEFINITIONS.map((definition) => definition.slug).sort())
  for (const definition of API_APP_DEFINITIONS) assert.deepStrictEqual(apiDefinition(definition.slug), definition)
})
