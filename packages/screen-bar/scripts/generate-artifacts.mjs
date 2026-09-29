import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screenBarJsonSchema, screenBarMessageJsonSchema, screenBarFixtures } from '../src/index.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mode = process.argv[2]
if (mode !== '--write' && mode !== '--check') throw new Error('Usage: generate-artifacts.mjs --write|--check')
const artifacts = new Map([
  ['schema/screen-bar.json', screenBarJsonSchema], ['schema/screen-bar-message.json', screenBarMessageJsonSchema],
  ...Object.entries(screenBarFixtures).map(([name, bar]) => [`fixtures/${name}.json`, bar]),
])
for (const [file, value] of artifacts) {
  const path = resolve(root, file)
  const expected = `${JSON.stringify(value, null, 2)}\n`
  if (mode === '--write') {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, expected)
  } else if (await readFile(path, 'utf8').catch(() => '') !== expected) {
    throw new Error(`${path} has drifted; run pnpm --filter @nessie/screen-bar generate`)
  }
}
