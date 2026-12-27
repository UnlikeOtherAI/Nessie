import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rollup } from 'rollup'
import config from './drawing.rollup.config.mjs'

const bundle = new URL('../ios/DrawingRenderer.generated.js', import.meta.url)

export async function buildDrawingRenderer({ check = false } = {}) {
  const { output, ...options } = config
  const build = await rollup({
    ...options,
    onwarn(warning, warn) {
      if (warning.code === 'UNRESOLVED_IMPORT') throw new Error(warning.message)
      warn(warning)
    },
  })
  try {
    const { output: chunks } = await build.generate(output)
    const contents = chunks[0].code.replaceAll('\r\n', '\n')
    if (check) {
      if ((await readFile(bundle, 'utf8')).replaceAll('\r\n', '\n') !== contents) {
        throw new Error(fileURLToPath(bundle) + ' is stale; run pnpm --filter @nessie/mobile generate:drawing-renderer')
      }
    } else {
      await writeFile(bundle, contents)
    }
  } finally {
    await build.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await buildDrawingRenderer({ check: process.argv.includes('--check') })
}
