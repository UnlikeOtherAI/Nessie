import { readFile, writeFile } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rollup } from 'rollup'
import config from './rollup.config.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const bundle = new URL('../ios/ClientsRenderer.generated.js', import.meta.url)
const inputs = new URL('./inputs.generated.json', import.meta.url)

export async function buildClientsRenderer({ check = false } = {}) {
  const { output, ...options } = config
  const sources = []
  const sourceGraph = {
    name: 'clients-renderer-inputs',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        const file = relative(root, id).split(sep).join('/')
        if (/^(admin|packages)\//.test(file) && !file.includes('/node_modules/')) sources.push(file)
      }
      sources.sort()
      if (!sources.includes('packages/schemas/src/newsletter-email-render.ts')) throw new Error('Missing email renderer in build graph')
    },
  }
  const build = await rollup({ ...options, plugins:[...options.plugins, sourceGraph], onwarn(warning, warn) {
    if (warning.code === 'UNRESOLVED_IMPORT') throw new Error(warning.message)
    warn(warning)
  } })
  try {
    const { output: chunks } = await build.generate(output)
    // Rollup preserves newlines from the JavaScript entry, including CRLF from Windows checkouts.
    const artifacts = [[bundle, chunks[0].code.replaceAll('\r\n', '\n')], [inputs, JSON.stringify(sources, null, 2) + '\n']]
    for (const [file, contents] of artifacts) {
      if (check) {
        if ((await readFile(file, 'utf8')).replaceAll('\r\n','\n') !== contents) {
          throw new Error(fileURLToPath(file) + ' is stale; run pnpm --filter @nessie/mobile generate:clients-renderer')
        }
      } else { await writeFile(file, contents) }
    }
    return sources
  } finally { await build.close() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await buildClientsRenderer({ check:process.argv.includes('--check') })
}
