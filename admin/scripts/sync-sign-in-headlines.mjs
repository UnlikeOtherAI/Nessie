import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const write = process.argv.includes('--write')

// JSONC is the editorial source so local adaptations keep their comments.
// Generated auth keys use the existing lazy locale loader and translation gate.
for (const locale of locales) {
  const directory = new URL('../src/i18n/locales/' + locale + '/', import.meta.url)
  const sourcePath = new URL('sign-in-headlines.jsonc', directory)
  const source = '{"headlines":\n' + await readFile(sourcePath, 'utf8') + '\n}'
  const parsed = ts.parseConfigFileTextToJson(fileURLToPath(sourcePath), source)
  if (parsed.error) throw new Error(locale + ': invalid headline JSONC')
  const values = parsed.config.headlines
  if (!Array.isArray(values) || values.length !== 50
    || values.some(value => typeof value !== 'string' || !value.trim())
    || new Set(values).size !== 50) {
    throw new Error(locale + ': expected 50 distinct, non-empty sign-in headlines')
  }
  const headlines = Object.fromEntries(values.map((value, index) => [String(index + 1).padStart(2, '0'), value]))
  const catalogPath = new URL('auth.json', directory)
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
  if (write) {
    delete catalog.surface.title
    catalog.surface.headlines = headlines
    await writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n')
  } else if ('title' in catalog.surface || JSON.stringify(catalog.surface.headlines) !== JSON.stringify(headlines)) {
    throw new Error(locale + ': headline source/catalog drift; run node admin/scripts/sync-sign-in-headlines.mjs --write')
  }
}
console.log('Sign-in headlines: 50 approved slots in each of 7 locales; source and catalogs match.')
