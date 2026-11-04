import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)

// The same browser entry used by wireframe-mobile. Bundle the pinned upstream
// source once for Node validation and the lazy browser viewer; never fork it.
await build({
  entryPoints: [require.resolve('wireframes/renderer/src/index.ts')],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
})
