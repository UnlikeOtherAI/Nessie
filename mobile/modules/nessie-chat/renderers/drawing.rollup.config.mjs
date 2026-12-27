// With workspace dependencies installed, run from the repository root:
// pnpm --filter @nessie/mobile run generate:drawing-renderer
import { existsSync, readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const schemas = resolve(here, '../../../../packages/schemas/src')
const wireframesDist = resolve(here, '../../../../packages/wireframes/dist/index.js')
const requireSchema = createRequire(resolve(schemas, '../package.json'))
const publicModules = JSON.parse(readFileSync(resolve(schemas, '../package.json'), 'utf8')).exports
const zodRoot = dirname(requireSchema.resolve('zod/package.json'))

export default {
  input: resolve(here, 'drawing-renderer.mjs'),
  output: {
    file: resolve(here, '../ios/DrawingRenderer.generated.js'),
    format: 'iife',
    name: 'DrawingRenderer',
    footer: 'if (typeof module !== "undefined" && module.exports) module.exports = DrawingRenderer;',
    banner: '// Generated from the wireframe and HTML drawing engine. See renderers/drawing.rollup.config.mjs.\n'
      + '/*! Zod\n' + readFileSync(resolve(zodRoot, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n').trim() + '\n*/',
  },
  treeshake: { moduleSideEffects: false, propertyReadSideEffects: false },
  plugins: [{
    name: 'offline-drawing-sources',
    resolveId(source, importer) {
      if (!importer) return source
      if (source === '@nessie/wireframes') {
        if (!existsSync(wireframesDist)) {
          throw new Error('Missing packages/wireframes/dist/index.js; run pnpm --filter @nessie/wireframes build')
        }
        return wireframesDist
      }
      if (source.startsWith('@nessie/schemas/')) {
        const target = publicModules['./' + source.slice('@nessie/schemas/'.length)]?.types
        if (!target) throw new Error('Missing schema subpath: ' + source)
        return resolve(schemas, '..', target)
      }
      if (source === 'zod') return resolve(zodRoot, 'index.js')
      if (source.startsWith('/') || /^[A-Z]:[\\/]/i.test(source)) return source
      if (!source.startsWith('.')) return { id: source, external: true, moduleSideEffects: false }
      const base = resolve(dirname(importer), source.replace(/\.js$/, ''))
      if (existsSync(base + '.ts')) return base + '.ts'
      if (existsSync(base + '.js')) return base + '.js'
      if (existsSync(base + '/index.ts')) return base + '/index.ts'
      return null
    },
    load(id) {
      if (!id.endsWith('.ts')) return null
      let js = stripTypeScriptTypes(readFileSync(id, 'utf8').replaceAll('\r\n', '\n'), { mode: 'transform' })
      const initializers = this.parse(js).body.flatMap(node => {
        const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node
        return declaration?.type === 'VariableDeclaration'
          ? declaration.declarations.map(d => d.init).filter(Boolean)
          : []
      })
      for (const init of initializers.reverse()) {
        js = js.slice(0, init.start) + '/* @__PURE__ */ (() => (' + js.slice(init.start, init.end) + '))()'
          + js.slice(init.end)
      }
      return js
    },
    generateBundle(_, chunks) {
      for (const chunk of Object.values(chunks)) {
        if (chunk.type === 'chunk' && (chunk.imports.length || chunk.dynamicImports.length)) {
          throw new Error('The offline drawing renderer must be self-contained: ' + chunk.imports.join(', '))
        }
      }
    },
  }],
}
