import { createRequire } from 'node:module'
import { copyFile, writeFile } from 'node:fs/promises'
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

// API consumers resolve workspace contracts from dist during production builds.
await copyFile('index.d.ts', 'dist/index.d.ts')

// A same-origin asset works under the hosted admin's script-src 'self'.
// Per-page state is inert JSON on the preview root, never executable source.
const { buildRuntimeJsFromWindowContext } = await import('./dist/index.js')
await writeFile('dist/runtime.js',
  'window.WF_RUNTIME_CONTEXT = JSON.parse(document.documentElement.getAttribute("data-wireframe-context") || "{}");\n'
  // The preview starts where the reader was, and says where they are: another view of the same page takes its place.
  + 'window.scrollTo(0, Number(document.documentElement.getAttribute("data-wireframe-scroll")) || 0);\n'
  + 'window.addEventListener("scroll", () => window.parent.postMessage('
  + '{ type: "wf:scroll", top: window.scrollY }, "*"), { passive: true });\n'
  + buildRuntimeJsFromWindowContext())
