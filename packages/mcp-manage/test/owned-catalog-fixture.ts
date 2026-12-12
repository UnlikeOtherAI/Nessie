import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import { catalogMaterialDigest, catalogSha256 } from '../src/owned-catalog/material.js'
import { OwnedCatalogEntrySchema, OwnedCatalogManifestSchema } from '@nessie/schemas/owned-catalog-wire'
import type { OwnedCatalogSnapshot } from '../src/owned-catalog/client.js'

export const catalogFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/owned-catalog/${name}-v1.json`, import.meta.url), 'utf8')

export const snapshotFixture = (sequence = 1, suffix = randomUUID()): OwnedCatalogSnapshot => {
  const raw = JSON.parse(catalogFixture('catalog')) as { entries: unknown[] }
  const entry = OwnedCatalogEntrySchema.parse(raw.entries[0])
  entry.id = `registry:com.example/${suffix}`
  entry.identity = { kind: 'registry', name: `com.example/${suffix}` }
  entry.metadata.description = 'A synthetic server used exclusively in catalog importer verification.'
  entry.materialDigest = catalogMaterialDigest(entry)
  const manifest = OwnedCatalogManifestSchema.parse(JSON.parse(catalogFixture('manifest')) as unknown)
  manifest.sequence = sequence
  manifest.catalogSha256 = catalogSha256(JSON.stringify({ schemaVersion: 1, sequence, entries: [entry] }))
  return { entries: [entry], manifest, revision: 'a'.repeat(40), trusted: true }
}
