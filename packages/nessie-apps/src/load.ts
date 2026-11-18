import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { NessieAppEntrySchema, NessieAppManifestSchema, type NessieAppManifest } from './schema.js'

/**
 * The manifest's files, beside `src/` and `dist/` in this package. Read by the
 * deploy-time sync (`api` `sync:apps`) and by tests, never by a request: the
 * rows the sync writes are what every request reads.
 */
export const NESSIE_APPS_DIRECTORY = fileURLToPath(new URL('../apps/', import.meta.url))

/**
 * Parse every `apps/<slug>.json`. A file that fails its schema, is named for
 * a different slug, or repeats another entry's id, slug or name stops the load
 * with the file and the reason.
 */
export const loadNessieAppManifest = (directory: string = NESSIE_APPS_DIRECTORY): NessieAppManifest => {
  const files = readdirSync(directory).filter((file) => file.endsWith('.json')).sort()
  const entries = files.map((file) => {
    const parsed = NessieAppEntrySchema.safeParse(JSON.parse(readFileSync(join(directory, file), 'utf8')) as unknown)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(entry)'}: ${issue.message}`)
      throw new Error(`Nessie app ${file} is invalid: ${issues.join('; ')}`)
    }
    if (`${parsed.data.slug}.json` !== file) throw new Error(`Nessie app ${file} declares slug ${parsed.data.slug}`)
    return parsed.data
  })
  return NessieAppManifestSchema.parse({ entries })
}
