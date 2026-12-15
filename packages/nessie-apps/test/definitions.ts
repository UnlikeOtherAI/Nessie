import assert from 'node:assert/strict'

import type { ApiAppDefinition } from '@nessie/api-apps'

import { loadNessieAppManifest } from '../src/load.js'
import type { NessieAppEntry } from '../src/schema.js'

/** The shipped manifest, parsed once for the tests that read real entries. */
export const MANIFEST = loadNessieAppManifest()

export const entryOf = (slug: string): NessieAppEntry => {
  const found = MANIFEST.entries.find((entry) => entry.slug === slug)
  assert.ok(found, slug)
  return found
}

/** One shipped API app's definition, as the `api` provider receives it from its catalogue row. */
export const apiDefinition = (slug: string): ApiAppDefinition => {
  const found = entryOf(slug)
  assert.equal(found.kind, 'api', slug)
  return (found as Extract<NessieAppEntry, { kind: 'api' }>).definition
}
