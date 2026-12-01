// With the workspace dependencies installed, run from the repository root:
// npm exec --package=rollup@4.60.1 -- rollup -c mobile/modules/nessie-chat/renderers/rollup.config.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const schemas = resolve(here, '../../../../packages/schemas/src')
const designDir = resolve(schemas, '../../newsletter-designs/src/catalogue')
const requireSchema = createRequire(resolve(schemas, '../package.json'))
const zodRoot = dirname(requireSchema.resolve('zod/package.json'))
export default {
  input: resolve(here, 'clients-renderer.mjs'),
  output: { file: resolve(here, '../ios/ClientsRenderer.generated.js'), format: 'iife', name: 'ClientsRenderer',
    banner: '// Generated from the newsletter and contact form contract. See renderers/rollup.config.mjs.\n'
      + '/*! Zod\n' + readFileSync(resolve(zodRoot, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n').trim() + '\n*/' },
  treeshake: { moduleSideEffects: false, propertyReadSideEffects: false },
  plugins: [{
    name: 'offline-rendering-sources',
    resolveId(source, importer) {
      if (!importer) return source
      if (source === 'native-design-catalogue' || source === '@nessie/schemas') return '\0' + source
      if (source === 'zod') return resolve(zodRoot, 'index.js')
      if (source.startsWith('/') || /^[A-Z]:[\\/]/i.test(source)) return source
      if (!source.startsWith('.')) return { id: source, external: true, moduleSideEffects: false }
      const path = resolve(dirname(importer), source.replace(/\.js$/, ''))
      if (existsSync(path + '.ts')) return path + '.ts'
      if (existsSync(path + '.js')) return path + '.js'
      return null
    },
    load(id) {
      if (id === '\0@nessie/schemas') {
        return ['newsletter-email', 'newsletter-design'].map(name =>
          'export * from ' + JSON.stringify(resolve(schemas, name + '.ts'))).join('\n')
      }
      if (id === '\0native-design-catalogue') {
        const names = readdirSync(designDir).filter(name => name.endsWith('.ts')).sort()
        return names.map((name, index) => 'import d' + index + ' from ' + JSON.stringify(resolve(designDir, name)))
          .join('\n') + '\nexport default [' + names.map((_, index) => 'd' + index).join(',') + ']'
      }
      if (!id.endsWith('.ts')) return null
      let js = stripTypeScriptTypes(readFileSync(id, 'utf8').replaceAll('\r\n', '\n'), { mode: 'transform' })
      // These source modules declare schemas, words and renderers. Their constants
      // have no registration side effects. Mark initializers pure so unused Zod,
      // transport and web-only declarations can leave the offline resource.
      const initializers = this.parse(js).body.flatMap(node => {
        const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node
        return declaration?.type === 'VariableDeclaration' ? declaration.declarations.map(d => d.init).filter(Boolean) : []
      })
      for (const init of initializers.reverse()) {
        js = js.slice(0, init.start) + '/* @__PURE__ */ (() => (' + js.slice(init.start, init.end) + '))()' + js.slice(init.end)
      }
      return js
    },
    generateBundle(_, chunks) {
      for (const chunk of Object.values(chunks)) {
        if (chunk.type === 'chunk' && (chunk.imports.length || chunk.dynamicImports.length)) {
          throw new Error('The offline renderer must be self-contained: ' + chunk.imports.join(', '))
        }
      }
    },
  }],
}
