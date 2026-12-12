// Regenerate the common offline catalogue with the same policy as Cloudflare's publisher.
// Usage: node scripts/sync-dictation-catalog.mjs <upstream-catalog.json>
import { readFile, writeFile } from 'node:fs/promises'
import { composeCatalogue } from '../infrastructure/dictation-models/catalogue.mjs'
if (!process.argv[2]) throw Error('Provide the upstream catalogue JSON path')
const bytes = await readFile(process.argv[2])
const { catalogue } = composeCatalogue(JSON.parse(bytes))
await writeFile(new URL('../native/dictation/catalog.json', import.meta.url), JSON.stringify(catalogue, null, 2) + '\n')
console.log(`Generated ${catalogue.models.length} models with platform variants`)
