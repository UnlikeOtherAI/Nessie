import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { NessieAppEntrySchema } from '../src/index.js'
import { loadNessieAppManifest, NESSIE_APPS_DIRECTORY } from '../src/load.js'
import { entryOf, MANIFEST } from './definitions.js'

/** The manifest's own rules: closed entries, one file per slug, and identities that never repeat. */

const fileOf = (slug: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(NESSIE_APPS_DIRECTORY, `${slug}.json`), 'utf8')) as Record<string, unknown>

const withDirectory = (files: Record<string, unknown>, run: (directory: string) => void): void => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-apps-'))
  try {
    for (const [name, value] of Object.entries(files)) writeFileSync(join(directory, name), JSON.stringify(value))
    run(directory)
  } finally { rmSync(directory, { recursive: true, force: true }) }
}

test('every shipped file parses and is named for its slug', () => {
  assert.ok(MANIFEST.entries.length >= 94)
  for (const entry of MANIFEST.entries) assert.match(entry.catalogId, /^[0-9a-f-]{36}$/)
})

test('an entry is closed: an undeclared field, an unknown kind or an undeclared sign-in fails', () => {
  assert.equal(NessieAppEntrySchema.safeParse({ ...fileOf('notion'), note: 'x' }).success, false)
  assert.equal(NessieAppEntrySchema.safeParse({ ...fileOf('notion'), kind: 'plugin' }).success, false)
  const notion = fileOf('notion') as { remotes: Array<{ auth: Record<string, unknown> }> }
  notion.remotes[0]!.auth.method = 'unknown'
  assert.equal(NessieAppEntrySchema.safeParse(notion).success, false)
  const gmail = fileOf('gmail') as { listing: Record<string, unknown> }
  gmail.listing.integration = 'not-an-integration'
  assert.equal(NessieAppEntrySchema.safeParse(gmail).success, false)
})

test('an API entry\'s definition names the entry\'s own slug and catalogue id', () => {
  const discord = fileOf('discord') as { definition: Record<string, unknown> }
  assert.equal(NessieAppEntrySchema.safeParse(discord).success, true)
  assert.equal(NessieAppEntrySchema.safeParse({ ...discord, slug: 'other' }).success, false)
  assert.equal(NessieAppEntrySchema.safeParse({ ...discord, catalogId: '6b0e1d2c-3f4a-4b5c-8d6e-7f8091a2b3c4' }).success,
    false)
})

test('the loader refuses a file named for another slug and two entries sharing an id', () => {
  withDirectory({ 'other.json': fileOf('notion') }, (directory) => {
    assert.throws(() => loadNessieAppManifest(directory), /declares slug notion/)
  })
  const linear = fileOf('linear')
  withDirectory({ 'notion.json': fileOf('notion'), 'linear.json': { ...linear, catalogId: entryOf('notion').catalogId } },
    (directory) => { assert.throws(() => loadNessieAppManifest(directory), /share the catalogue id/) })
})

test('a Google Workspace built-in names its Google permissions, and no other built-in does', () => {
  const drive = fileOf('google-drive') as { listing: Record<string, unknown> }
  assert.equal(NessieAppEntrySchema.safeParse(drive).success, true)
  assert.equal(NessieAppEntrySchema.safeParse({ ...drive, listing: { ...drive.listing, googleCapabilities: undefined } })
    .success, false)
  assert.equal(NessieAppEntrySchema.safeParse({ ...drive, listing: { ...drive.listing, googleCapabilities: ['drive.all'] } })
    .success, false)
  const slack = fileOf('slack') as { listing: Record<string, unknown> }
  assert.equal(NessieAppEntrySchema.safeParse({ ...slack, listing: { ...slack.listing, googleCapabilities: ['drive.read'] } })
    .success, false)
})

test('only DeepCRM carries a remote of its own among the products', () => {
  const deepWater = fileOf('deep-water')
  const deepCrm = fileOf('deep-crm')
  assert.equal(NessieAppEntrySchema.safeParse({ ...deepWater, remote: deepCrm.remote }).success, false)
  assert.equal(NessieAppEntrySchema.safeParse({ ...deepCrm, remote: undefined }).success, false)
})
