// Reproduce the source map without building the app or loading its modules.
// Run from the repository root: node docs/reviews/2026-10-16-admin-components/inventory.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'

const output = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(output, '../../..')
const slash = (value) => value.split(path.sep).join('/')
const relative = (value) => slash(path.relative(root, value))
const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true })
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))
  .flatMap((entry) => entry.isDirectory()
    ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)])
const files = walk(path.join(root, 'admin/src')).filter((file) => /\.(ts|tsx)$/.test(file))
const sourcePaths = new Set(files)
const modules = new Map()
const symbols = []
const usage = []
const overlays = new Map()
const edges = []
const external = new Map()
const isComponentName = (name) => /^[A-Z]/.test(name)
const hasJsx = (node) => {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true
  return ts.forEachChild(node, hasJsx) === true
}
const runtimeImport = (node) => {
  const clause = node.importClause
  if (!clause) return true
  if (clause.isTypeOnly) return false
  if (clause.name || !clause.namedBindings || ts.isNamespaceImport(clause.namedBindings)) return true
  return clause.namedBindings.elements.some((binding) => !binding.isTypeOnly)
}
const runtimeExport = (node) => !node.isTypeOnly && (!node.exportClause
  || !ts.isNamedExports(node.exportClause)
  || node.exportClause.elements.some((binding) => !binding.isTypeOnly))
const resolveLocal = (file, specifier) => {
  const base = path.resolve(path.dirname(file), specifier)
  const stem = base.replace(/\.(js|jsx)$/, '')
  return [base, `${stem}.ts`, `${stem}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]
    .find((candidate) => sourcePaths.has(candidate))
}
const addEdge = (file, specifier, kind, line) => {
  const source = relative(file)
  if (specifier.startsWith('.')) {
    const target = resolveLocal(file, specifier)
    edges.push({ source, target: target ? relative(target) : specifier, kind, line,
      resolved: Boolean(target) })
  } else {
    const pkg = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/')
      : specifier.split('/')[0]
    const key = `${pkg}\t${kind}`
    if (!external.has(key)) external.set(key, { package: pkg, kind, sources: new Set() })
    external.get(key).sources.add(source)
  }
}

for (const file of files) {
  const content = fs.readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true)
  const name = relative(file)
  const lineAt = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  modules.set(name, { path: name, bytes: Buffer.byteLength(content), lines: content.split('\n').length,
    components: [], importedBy: new Set(), jsxTags: new Set() })
  overlays.set(name, { calls: 0, roles: new Set() })
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      addEdge(file, node.moduleSpecifier.text, runtimeImport(node) ? 'static' : 'type', lineAt(node))
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier
      && ts.isStringLiteral(node.moduleSpecifier)) {
      addEdge(file, node.moduleSpecifier.text, runtimeExport(node) ? 'static' : 'type', lineAt(node))
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0]
      if (argument && ts.isStringLiteral(argument)) addEdge(file, argument.text, 'dynamic', lineAt(node))
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'useOverlay') overlays.get(name).calls++
    if (ts.isFunctionDeclaration(node) && node.name && isComponentName(node.name.text) && hasJsx(node)) {
      symbols.push({ path: name, line: lineAt(node), name: node.name.text, shape: 'function' })
      modules.get(name).components.push(node.name.text)
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      && isComponentName(node.name.text) && node.initializer && hasJsx(node.initializer)) {
      symbols.push({ path: name, line: lineAt(node), name: node.name.text, shape: 'variable' })
      modules.get(name).components.push(node.name.text)
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source)
      modules.get(name).jsxTags.add(tag)
      usage.push({ path: name, line: lineAt(node), tag })
      for (const attribute of node.attributes.properties) {
        if (ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'role'
          && attribute.initializer && ts.isStringLiteral(attribute.initializer)) {
          overlays.get(name).roles.add(attribute.initializer.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const adjacency = new Map()
for (const edge of edges) {
  if (!edge.resolved || edge.kind !== 'static') continue
  modules.get(edge.target).importedBy.add(edge.source)
  if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set())
  adjacency.get(edge.source).add(edge.target)
}
const initial = new Set()
const queue = ['admin/src/main.tsx']
while (queue.length) {
  const current = queue.pop()
  if (initial.has(current)) continue
  initial.add(current)
  queue.push(...(adjacency.get(current) ?? []))
}
const trace = (target, blocked = new Set()) => {
  const previous = new Map([['admin/src/main.tsx', null]])
  const pending = ['admin/src/main.tsx']
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index]
    for (const next of adjacency.get(current) ?? []) {
      if (blocked.has(next) || previous.has(next)) continue
      previous.set(next, current)
      pending.push(next)
    }
  }
  if (!previous.has(target)) return null
  const result = []
  for (let current = target; current; current = previous.get(current)) result.unshift(current)
  return result
}
const blockedEntries = [
  'admin/src/components/features/projects/kanban/CreateTicketDialog.tsx',
  'admin/src/components/features/dashboards/DashboardWorkspacePanel.tsx',
]
const tracedTargets = [
  'admin/src/components/shared/markdown-editor/MarkdownEditor.tsx',
  'admin/src/components/features/dashboards/DashboardGrid.tsx',
]
fs.writeFileSync(path.join(output, 'startup-paths.json'), `${JSON.stringify({
  limits: 'Conservative module paths, not symbol-level tree shaking or measured network requests.',
  blockedEntries,
  targets: tracedTargets.map((target) => ({ target, baselinePath: trace(target),
    remainingPathWithoutBothEntries: trace(target, new Set(blockedEntries)) })),
}, null, 2)}\n`)
const tsv = (file, columns, rows) => fs.writeFileSync(path.join(output, file),
  `${[columns, ...rows].map((row) => row.map((cell) => {
    const value = String(cell).replaceAll('\t', ' ').replaceAll('\r', '').replaceAll('\n', ' ')
    return !value || value.includes('"') ? `"${value.replaceAll('"', '""')}"` : value
  }).join('\t')).join('\n')}\n`)
tsv('modules.tsv', ['path', 'source_bytes', 'lines', 'component_candidates', 'static_importer_count',
  'static_from_main', 'jsx_tags'], [...modules.values()].map((module) => [module.path,
  module.bytes, module.lines, module.components.join(';'), module.importedBy.size,
  initial.has(module.path), [...module.jsxTags].sort().join(';')]))
tsv('components.tsv', ['path', 'line', 'name', 'shape'], symbols.map((symbol) => [symbol.path,
  symbol.line, symbol.name, symbol.shape]))
tsv('imports.tsv', ['source', 'line', 'target', 'kind', 'resolved_admin_source'],
  edges.map((edge) => [edge.source, edge.line, edge.target, edge.kind, edge.resolved]))
tsv('jsx-usage.tsv', ['path', 'line', 'tag'], usage.map((use) => [use.path, use.line, use.tag]))
const popupTags = new Set(['Dialog', 'ConfirmDialog', 'Sheet', 'Popover', 'ContextMenu',
  'OverlayCard', 'HoverHint', 'RailTooltip', 'OverlayPortal', 'CardViewport'])
const popupRows = [...modules.values()].filter((module) => {
  const state = overlays.get(module.path)
  return /dialog|modal|sheet|popover|menu|picker|tooltip|toast|alert|confirm|prompt|dropdown/i
    .test(module.path) || state.calls || ['dialog', 'alertdialog', 'tooltip', 'menu', 'listbox']
    .some((role) => state.roles.has(role)) || [...module.jsxTags].some((tag) => popupTags.has(tag))
})
tsv('popup-map.tsv', ['path', 'component_candidates', 'shared_shell_tags', 'direct_useOverlay_calls',
  'literal_roles', 'static_from_main'], popupRows.map((module) => [module.path,
  module.components.join(';'), [...module.jsxTags].filter((tag) => popupTags.has(tag)).sort().join(';'),
  overlays.get(module.path).calls, [...overlays.get(module.path).roles].sort().join(';'),
  initial.has(module.path)]))
const featurePrefix = 'admin/src/components/features/'
const domains = [...new Set([...modules.keys()].filter((file) => file.startsWith(featurePrefix))
  .map((file) => file.slice(featurePrefix.length).split('/')[0]))].sort()
const sharedNames = new Set([...symbols.filter((symbol) => symbol.path.startsWith('admin/src/components/')
  && !symbol.path.startsWith(featurePrefix)).map((symbol) => symbol.name)])
tsv('feature-map.tsv', ['feature_domain', 'source_modules', 'component_candidates',
  'shared_component_tags', 'direct_outside_importers', 'external_runtime_packages'], domains.map((domain) => {
  const prefix = `${featurePrefix}${domain}/`
  const owned = [...modules.values()].filter((module) => module.path.startsWith(prefix))
  const tags = [...new Set(owned.flatMap((module) => [...module.jsxTags]
    .filter((tag) => sharedNames.has(tag))))].sort()
  const importers = [...new Set(edges.filter((edge) => edge.resolved && edge.kind !== 'type'
    && edge.target.startsWith(prefix) && !edge.source.startsWith(prefix))
    .map((edge) => `${edge.source}:${edge.line} (${edge.kind})`))].sort()
  const packages = [...new Set([...external.values()].filter((entry) => entry.kind !== 'type'
    && [...entry.sources].some((file) => file.startsWith(prefix)))
    .map((entry) => entry.package))].sort()
  return [domain, owned.length, symbols.filter((symbol) => symbol.path.startsWith(prefix)).length,
    tags.join(';'), importers.join(';'), packages.join(';')]
}))
tsv('external-imports.tsv', ['package', 'kind', 'source_count', 'sources'],
  [...external.values()].sort((a, b) => a.package.localeCompare(b.package, 'en')
    || a.kind.localeCompare(b.kind, 'en')).map((entry) => [entry.package, entry.kind,
    entry.sources.size, [...entry.sources].sort().join(';')]))
const lastAdminSourceCommit = execFileSync('git', ['log', '-1', '--format=%H', '--', 'admin/src'],
  { cwd: root, encoding: 'utf8' }).trim()
const summary = {
  lastAdminSourceCommit,
  sourceTree: execFileSync('git', ['rev-parse', 'HEAD:admin/src'],
    { cwd: root, encoding: 'utf8' }).trim(),
  sourceModules: modules.size,
  sourceBytes: [...modules.values()].reduce((sum, module) => sum + module.bytes, 0),
  componentCandidates: symbols.length,
  componentModules: [...modules.values()].filter((module) => module.components.length).length,
  staticReachableFromMain: initial.size,
  dynamicImportEdges: edges.filter((edge) => edge.kind === 'dynamic').length,
  popupDiscoveryModules: popupRows.length,
  featureDomains: domains.length,
  layers: Object.fromEntries([...new Set([...modules.keys()].map((file) => file.split('/')[2]))]
    .sort().map((layer) => [layer, [...modules.keys()].filter((file) => file.split('/')[2] === layer).length])),
  definitions: {
    components: 'Named PascalCase functions or variables whose subtree contains JSX; candidates, not a React type check. Excludes JSX-free wrappers and classes.',
    imports: 'AST import/export declarations and literal import() calls. Explicit type-only edges excluded from runtime reachability.',
    reachability: 'Conservative static relative-import closure from main.tsx within admin/src. Ignores tree shaking, conditional elimination, workspace internals and dynamic fetch timing. Not a bundle measurement.',
    coverage: 'Every .ts/.tsx file under admin/src, including declarations and src fixtures. Source bytes are UTF-8, not delivered or compressed bytes.',
  },
}
fs.writeFileSync(path.join(output, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify(summary, null, 2))
