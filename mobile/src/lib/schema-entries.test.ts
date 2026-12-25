import assert from 'node:assert/strict'
import test from 'node:test'
import { URL, fileURLToPath } from 'node:url'
import { build } from 'esbuild'

test('the schema entry the app shares with Kelpie bundles without server modules', async () => {
  const { metafile } = await build({
    stdin: {
      contents: `export * from '@nessie/schemas/kelpie-host'`,
      resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
    },
    bundle: true, platform: 'browser', write: false, logLevel: 'silent', metafile: true,
  })
  const inputs = Object.keys(metafile.inputs).map(path => path.replaceAll('\\', '/'))
  assert.ok(inputs.some(path => path.endsWith('/schemas/dist/kelpie-host.js')), 'missing built kelpie-host')
  for (const path of inputs) {
    assert.doesNotMatch(path, /\/schemas\/dist\/(?:index|chat-surface|integrations|jobs|kelpie)\.js$/u)
    assert.doesNotMatch(path, /kelpie-shared/u)
  }
})
