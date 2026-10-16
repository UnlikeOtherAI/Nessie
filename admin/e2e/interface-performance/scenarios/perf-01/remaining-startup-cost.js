// Read a saved normal-build inventory; this script never builds or changes product output.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { REPO_ROOT } from '../../../navigation/lib/config.mjs'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, 'module-audit': { type: 'string' },
  'build-manifest': { type: 'string' }, 'product-revision': { type: 'string' },
} })
assert.ok(values.evidence && isAbsolute(values.evidence)
  && !values.evidence.replaceAll('\\', '/').includes('/.worktrees/'))
assert.match(values['product-revision'] ?? '', /^[a-f0-9]{40}$/)
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const hash = body => createHash('sha256').update(body).digest('hex')
const auditBody = await readFile(values['module-audit'])
const manifestBody = await readFile(values['build-manifest'])
const audit = JSON.parse(auditBody)
const manifest = JSON.parse(manifestBody)
for (const input of [audit, manifest]) assert.equal(input.productRevision, values['product-revision'])
const staticPaths = new Set([...audit.startupStaticChunks,
  ...manifest.htmlEntries.filter(path => path.endsWith('.js')).map(path => path.replace(/^\//, ''))])
const staticScripts = manifest.assets.filter(asset => staticPaths.has(asset.path))
assert.equal(staticScripts.length, staticPaths.size)
const fallbackPrefix = 'admin/src/i18n/locales/en-GB/'
const namespacePaths = git('ls-tree', '-r', '--name-only', values['product-revision'], '--', fallbackPrefix)
  .split('\n').filter(path => path.endsWith('.json'))
assert.ok(namespacePaths.length > 0, 'The named product has a complete fallback resource')
const resource = Object.fromEntries(namespacePaths.map(path => [basename(path, '.json'),
  JSON.parse(git('show', `${values['product-revision']}:${path}`))]))
const isolatedResource = Buffer.from(JSON.stringify(resource))
const families = {
  fallback: module => module.id.startsWith('src/i18n/locales/en-GB/'),
  schemaAndValidators: module => module.package === 'packages/schemas' || module.package === 'zod',
  dashboardGrid: module => module.id.startsWith('src/components/features/dashboards/')
    || ['react-grid-layout', 'react-draggable', 'react-resizable'].includes(module.package),
  nativeBridge: module => module.package === '@tauri-apps/api',
  iconLibraries: module => module.package.startsWith('@fortawesome/') || module.package === 'lucide-react',
  reactRouterAndQuery: module => ['react-dom', 'react-router', '@tanstack/query-core', '@tanstack/react-query']
    .includes(module.package),
}
const costs = Object.fromEntries(Object.entries(families).map(([name, matches]) => {
  const modules = audit.modules.filter(matches)
  return [name, { modules: modules.length,
    renderedBytes: modules.reduce((sum, module) => sum + module.renderedBytes, 0),
    largest: modules.slice(0, 8).map(module => ({ id: module.id, renderedBytes: module.renderedBytes })) }]
}))
const report = { productRevision: values['product-revision'], evaluatorRevision: git('rev-parse', 'HEAD'),
  evaluatorDirty: Boolean(git('status', '--porcelain')),
  inputs: { moduleAuditSha256: hash(auditBody), bundleManifestSha256: hash(manifestBody) },
  staticScripts, staticDecodedBytes: staticScripts.reduce((sum, asset) => sum + asset.decodedBytes, 0),
  staticGzip9Bytes: staticScripts.reduce((sum, asset) => sum + asset.gzipBytes, 0),
  selectedCatalogChunks: manifest.assets.filter(asset => /^assets\/catalog-[^/]+\.js$/.test(asset.path)),
  fallback: { namespaces: namespacePaths.length, isolatedCompactJsonBytes: isolatedResource.length,
    isolatedCompactJsonGzip9Bytes: gzipSync(isolatedResource, { level: 9 }).length,
    method: 'Complete product-pinned JSON resource, serialized in source-path order; isolated compression only.' },
  costs, largestPackages: audit.packages.slice(0, 12), largestModules: audit.modules.slice(0, 24),
  limitations: ['Module rendered lengths are tree-shaken/pre-minification rankings, not attributable gzip savings.',
    'Named structural families are not transitive dependency closures or independent removable boundaries.',
    'Isolated fallback compression is not an additive part of entry compression or a namespace-splitting saving.',
    'Static closure excludes on-intent chunks; actual first-content browser requests remain the transfer oracle.',
    'A saved older artifact does not establish current-main cost or hosted diagnostics size.'],
}
await mkdir(values.evidence, { recursive: true })
await writeFile(resolve(values.evidence, 'remaining-startup-cost.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ staticScripts: staticScripts.length, decodedBytes: report.staticDecodedBytes,
  gzip9Bytes: report.staticGzip9Bytes, fallback: report.fallback, costs }))
