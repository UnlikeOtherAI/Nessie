// Node module-customization hooks that stand in for Vite's asset handling, so
// a component that imports a stylesheet or a `?url` asset can be imported in a
// `node --test` run. IronCalc's own vitest setup does the equivalent through
// vitest's asset transform; node has no such transform, so this is it.
//
// Components can load their styles from either module system during tests.
import { createRequire, registerHooks } from 'node:module'

const PREFIX = 'nessie-asset:'
const require = createRequire(import.meta.url)

function resolve(specifier, context, next) {
  if (specifier.endsWith('.css') || specifier.endsWith('.svg') || specifier.includes('?url')) {
    return { format: 'module', shortCircuit: true, url: `${PREFIX}${specifier}` }
  }
  return next(specifier, context)
}

function load(url, context, next) {
  if (!url.startsWith(PREFIX)) return next(url, context)
  const specifier = url.slice(PREFIX.length)
  if (specifier.endsWith('.css')) {
    // Vite returns nothing useful from a side-effect stylesheet import either.
    return { format: 'module', shortCircuit: true, source: 'export default undefined' }
  }
  if (specifier.endsWith('.svg')) {
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(specifier)}` }
  }
  // `wasm_bg.wasm?url` is a URL in the browser and the engine fetches it. Under
  // node there is nothing to fetch, so the stub hands over the real bytes:
  // wasm-bindgen's `init` takes a BufferSource on exactly the same path, so the
  // engine under test is the published 0.8.4 wasm, not a fake.
  const file = require.resolve(specifier.replace(/\?url$/, ''))
  return {
    format: 'module',
    shortCircuit: true,
    source: [
      "import { readFileSync } from 'node:fs'",
      `export default readFileSync(${JSON.stringify(file)})`,
    ].join('\n'),
  }
}

registerHooks({ resolve, load })
