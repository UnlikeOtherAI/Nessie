import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

/**
 * Server builds and typechecks read every workspace package through its built declarations
 * (docs/standards/build-and-release.md, "Lint gates and generation ordering").
 * Workspace packages publish their sources as `types`, so a package — or a new
 * subpath export — missing from the shared declaration map does not
 * fail: the compiler quietly falls back to the source and type-checks that
 * package's whole implementation inside the consumer program again. This
 * exceeded the server heap allowance, so resolve every export of every package
 * each consumer depends on, directly or not, the way the
 * build does, and requires a declaration file from the package's own `dist`.
 *
 * Needs the server dependencies built, as Turbo does first.
 */
const repoRoot = resolve(import.meta.dirname, '../..')

type Manifest = {
  name: string
  dependencies?: Record<string, string>
  exports?: Record<string, unknown>
}

const readManifest = (directory: string): Manifest =>
  JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')) as Manifest

const workspaceDirectories = new Map<string, string>()
for (const line of readFileSync(resolve(repoRoot, 'pnpm-workspace.yaml'), 'utf8').split('\n')) {
  const entry = /^\s+-\s+"([^"]+)"/.exec(line)?.[1]
  if (!entry) continue
  const directories = entry.endsWith('/*')
    ? ts.sys.getDirectories(resolve(repoRoot, entry.slice(0, -2))).map((name) => `${entry.slice(0, -2)}/${name}`)
    : [entry]
  for (const directory of directories) {
    const absolute = resolve(repoRoot, directory)
    if (ts.sys.fileExists(resolve(absolute, 'package.json'))) {
      workspaceDirectories.set(readManifest(absolute).name, absolute)
    }
  }
}

const workspaceDependencies = (manifest: Manifest): string[] =>
  Object.entries(manifest.dependencies ?? {})
    .filter(([, version]) => version.startsWith('workspace:'))
    .map(([name]) => name)

const checkConsumer = (consumer: string, configName = 'tsconfig.build.json') => {
  const consumerRoot = resolve(repoRoot, consumer)
  const closure = new Set<string>()
  const pending = workspaceDependencies(readManifest(consumerRoot))
  while (pending.length > 0) {
    const name = pending.pop()!
    if (closure.has(name)) continue
    closure.add(name)
    const directory = workspaceDirectories.get(name)
    assert.ok(directory, `${name} is not a workspace package`)
    pending.push(...workspaceDependencies(readManifest(directory)))
  }

  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(consumerRoot, configName),
    undefined,
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => assert.fail(String(diagnostic.messageText)) },
  )
  assert.ok(config, `${consumer}/${configName} parses`)
  const importer = resolve(consumerRoot, 'src/index.ts')
  const normalize = (path: string) => path.split('\\').join('/').toLowerCase()
  const owners = [...workspaceDirectories.values()].sort((left, right) => right.length - left.length)
  const visited = new Set<string>()
  const checkReferences = (file: string): void => {
    const normalized = normalize(file)
    if (visited.has(normalized) || normalized.includes('/node_modules/')) return
    const owner = owners.find(directory => normalized.startsWith(`${normalize(directory)}/`))
    if (!owner) return
    const builtData = normalized.endsWith('.json')
    assert.ok(normalized.startsWith(`${normalize(resolve(owner, 'dist'))}/`)
      && (normalized.endsWith('.d.ts') || builtData),
      `${consumer} declaration graph imports implementation ${relative(repoRoot, file)}`)
    visited.add(normalized)
    // Descriptor declarations may name the generated ledger's JSON type. It is
    // data copied into dist, never a dependency's TypeScript implementation.
    if (builtData) return
    const tree = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false)
    const specifiers = new Set<string>()
    const walk = (node: ts.Node): void => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specifiers.add(node.moduleSpecifier.text)
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
        && ts.isStringLiteral(node.argument.literal)) specifiers.add(node.argument.literal.text)
      ts.forEachChild(node, walk)
    }
    walk(tree)
    for (const name of specifiers) {
      const dependency = ts.resolveModuleName(name, file, config.options, ts.sys).resolvedModule?.resolvedFileName
      if (dependency) checkReferences(dependency)
    }
  }

  test(`the ${consumer} build depends on workspace packages`, () => {
    if (consumer === 'packages/t3-session-gateway') {
      assert.ok(closure.has('@nessie/executor-protocol'))
      assert.ok(closure.has('@nessie/t3-session-source'))
      return
    }
    assert.ok(closure.has('@nessie/schemas'))
    if (consumer === 'api' || consumer === 'worker') assert.ok(closure.has('@nessie/executor-manage'))
    if (consumer === 'api') assert.ok(closure.has('@nessie/worker'))
    if (consumer !== 'admin') assert.ok(closure.has('@nessie/db'))
  })

  for (const name of [...closure].sort()) {
    const directory = workspaceDirectories.get(name)!
    const exports = readManifest(directory).exports ?? {}
    const typedSubpaths = Object.entries(exports)
      .flatMap(([subpath, target]) => {
        if (typeof target !== 'object' || target === null || !('types' in target)) return []
        if (!subpath.includes('*')) return [subpath]
        assert.equal(typeof target.types, 'string', `${name}${subpath} needs a type export pattern`)
        const pattern = resolve(directory, target.types as string).split('\\').join('/')
        const [prefix, suffix, ...extra] = pattern.split('*')
        assert.ok(prefix !== undefined && suffix !== undefined && extra.length === 0, pattern)
        // Resolve real exported modules, not the literal package/* specifier.
        const sources = ts.sys.readDirectory(directory, ['.ts'], undefined, [target.types as string])
        assert.ok(sources.length > 0, `${name}${subpath} must export at least one typed module`)
        return sources.map((source) => {
          const path = source.split('\\').join('/')
          assert.ok(path.startsWith(prefix) && path.endsWith(suffix), `${source} must match ${pattern}`)
          return subpath.replace('*', path.slice(prefix.length, path.length - suffix.length))
        })
      })

    for (const subpath of typedSubpaths) {
      const specifier = subpath === '.' ? name : `${name}${subpath.slice(1)}`
      test(`the ${consumer} build reads ${specifier} from its declarations`, () => {
        const resolved = ts.resolveModuleName(specifier, importer, config.options, ts.sys)
          .resolvedModule?.resolvedFileName
        assert.ok(resolved, `${specifier} does not resolve — build the ${consumer}'s dependencies first`)
        const expectedDirectory = normalize(`${resolve(directory, 'dist')}/`)
        assert.ok(
          normalize(resolved).startsWith(expectedDirectory) && resolved.endsWith('.d.ts'),
          `${specifier} resolves to ${relative(repoRoot, resolved)}, not a declaration file in `
            + `${relative(repoRoot, directory)}/dist — `
            + 'add it to worker/tsconfig.workspace-declarations.json paths, or build it first',
        )
        checkReferences(resolved)
      })
    }
  }
}

checkConsumer('api')
checkConsumer('worker')
checkConsumer('worker', 'test-harness/tool-group-evaluation/tsconfig.typecheck.json')
checkConsumer('packages/executor-manage')
checkConsumer('packages/executor-manage', 'tsconfig.typecheck.json')
checkConsumer('packages/team-admin')
checkConsumer('packages/mcp-manage')
checkConsumer('packages/dashboard')
checkConsumer('packages/t3-session-gateway')
checkConsumer('packages/t3-session-gateway', 'tsconfig.typecheck.json')

for (const consumer of ['api', 'worker', 'worker/test-harness/tool-group-evaluation', 'admin',
  'packages/executor-manage', 'packages/team-admin', 'packages/mcp-manage', 'packages/dashboard']) {
  test(`the ${consumer} runtime imports workspace values rather than declarations`, () => {
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', 'tsx',
      '--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { ExecutorCodingSessionSummarySchema } from '@nessie/schemas';
        assert.equal(typeof ExecutorCodingSessionSummarySchema.safeParse, 'function');
      `], { cwd: resolve(repoRoot, consumer), encoding: 'utf8', timeout: 30_000, windowsHide: true })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr || result.stdout)
  })
}

test('the T3 gateway runtime imports implementations rather than declaration paths', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', 'tsx',
    '--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { T3SocketWire } from '@nessie/t3-session-gateway';
      assert.equal(typeof T3SocketWire, 'function');
    `], { cwd: resolve(repoRoot, 'packages/t3-session-gateway'), encoding: 'utf8', timeout: 30_000, windowsHide: true })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr || result.stdout)
})
