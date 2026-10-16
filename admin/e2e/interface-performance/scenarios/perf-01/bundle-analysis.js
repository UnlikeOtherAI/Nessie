// Normal production build with a read-only Rollup module/dependency audit.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build } from 'vite'

const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence))
assert.ok(!values.evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Use durable evidence outside worktrees')
const admin = resolve(import.meta.dirname, '../../../../')
assert.ok(relative(admin, values.evidence).startsWith('..'))
process.chdir(admin)
await mkdir(values.evidence, { recursive: true })
const packageOf = (id) => {
  const dependency = id.lastIndexOf('/node_modules/')
  if (dependency >= 0) {
    const parts = id.slice(dependency + '/node_modules/'.length).split('/')
    return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  }
  return id.startsWith('src/') ? 'admin source' : id.startsWith('../packages/')
    ? id.split('/').slice(1, 3).join('/') : 'other workspace/build input'
}
await build({ plugins: [{ name: 'perf-01-startup-module-audit',
  async generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter((output) => output.type === 'chunk')
    const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
    const closure = new Set()
    const visit = (name) => {
      if (closure.has(name) || !byName.has(name)) return
      closure.add(name)
      for (const imported of byName.get(name).imports) visit(imported)
    }
    for (const chunk of chunks.filter((chunk) => chunk.isEntry)) visit(chunk.fileName)
    const modules = []
    for (const name of closure) for (const [raw, info] of Object.entries(byName.get(name).modules)) {
      const id = relative(admin, raw.replace(/^\0/, '')).replaceAll('\\', '/')
      modules.push({ id, package: packageOf(id), chunk: name, renderedBytes: info.renderedLength,
        originalBytes: info.originalLength })
    }
    const totals = new Map()
    for (const module of modules) totals.set(module.package,
      (totals.get(module.package) ?? 0) + module.renderedBytes)
    const report = { productRevision: execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8', windowsHide: true }).trim(),
      method: 'Read-only generateBundle metadata; rendered bytes are after tree shaking and before minification, not attributable gzip.',
      startupStaticChunks: [...closure],
      packages: [...totals].map(([name, renderedBytes]) => ({ name, renderedBytes }))
        .sort((left, right) => right.renderedBytes - left.renderedBytes),
      modules: modules.sort((left, right) => right.renderedBytes - left.renderedBytes),
      chunks: chunks.map((chunk) => ({ path: chunk.fileName, entry: chunk.isEntry,
        imports: chunk.imports, dynamicImports: chunk.dynamicImports, decodedBytes: Buffer.byteLength(chunk.code) })),
    }
    await writeFile(resolve(values.evidence, 'startup-modules.json'), `${JSON.stringify(report, null, 2)}\n`)
  },
}] })
