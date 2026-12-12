import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Language } from './languages'

export const resolveLocaleCatalogUrl = (_language: Language): string | null => null

const localesRoot = join(dirname(fileURLToPath(import.meta.url)), 'locales')

export const loadNodeLocaleCatalog = async (language: Language): Promise<Record<string, unknown>> => {
  const directory = join(localesRoot, language)
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
  const entries = await Promise.all(files.map(async (file) => [
    file.slice(0, -'.json'.length),
    JSON.parse(await readFile(join(directory, file), 'utf8')) as unknown,
  ] as const))
  return Object.fromEntries(entries)
}
