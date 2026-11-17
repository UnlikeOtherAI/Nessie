import assert from 'node:assert/strict'

import type { ApiAppDefinition } from '@nessie/api-apps'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'

/**
 * The shipped API app definitions, read from Nessie's manifest the way the
 * deploy-time sync reads them, and the source and catalogue transport a row
 * carries once the sync has written it. Tests only: no request reads the files.
 */
const MANIFEST = loadNessieAppManifest()

export const apiAppDefinition = (slug: string): ApiAppDefinition => {
  const entry = MANIFEST.entries.find((candidate) => candidate.slug === slug)
  assert.ok(entry?.kind === 'api', `${slug} is an API app`)
  return entry.definition
}

export const apiAppSource = (slug: string) =>
  ({ provider: 'api', definition: slug, app: apiAppDefinition(slug) }) as const

/** A catalogue row's default transport as `syncNessieApps` writes it for an API app. */
export const apiAppTransport = (slug: string) =>
  ({ transport: 'first_party', provider: 'api', definition: slug, app: apiAppDefinition(slug) }) as const
