// Run the admin's node:test files of one kind.
//
//   node scripts/run-tests.mjs unit <globs…>             — files that render nothing (`test`, run by CI)
//   node scripts/run-tests.mjs ui <globs…>               — files that render components (`test:ui`, manual)
//   node scripts/run-tests.mjs unit --changed-files a,b  — affected non-UI unit tests (+ invariant walkers)
//   node scripts/run-tests.mjs unit --component <id>     — one of the 6 @nessie/admin unit test components
//
// A UI test renders React — into a jsdom document or through react-dom's server
// or client renderer — or loads a support harness that does. They stay in the
// tree and run on demand; CI's unit suite leaves them out. The globs stay in
// package.json so `pnpm lint:test-globs` still sees what the scripts cover.
//
// A UI run loads `test/support/ui-setup.ts` first, so one file named on its own
// — `node scripts/run-tests.mjs ui test/<file>` — gets the app's words and the
// React global that the whole suite would have given it.
import { spawn } from 'node:child_process'
import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const UI_SETUP = './test/support/ui-setup.ts'
const CATALOG_SETUP = './test/support/catalog-setup.ts'
const UI_MARKERS = /from '(jsdom|react-dom\/server|react-dom\/client)'/
const UI_HARNESSES = /support\/phone-navigation-viewport-harness|deep-water-render-fixture/
const LOCAL_IMPORTS = /\b(?:from\s*|import\s*(?:\(\s*)?)['"](\.\.?\/[^'"]+)['"]/g
const TEMPLATE_LOCAL_IMPORTS = /\bimport\s*\(\s*`((?:\.\.?\/)[^`${}?]+)(?:\?[^`]*)?`\s*\)/g
const STRING_LITERAL_PATHS = /['"`]([^'"`${}\r\n]+)['"`]/g
const TEMPLATE_PREFIXES = /`([^`\r\n$]+)\$\{/g
const TREE_WALK_PATTERN = /\b(?:readdirSync|globSync|opendirSync)\b|['"]ls-files['"]/
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx']
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.css', '/index.ts', '/index.tsx']
const SKIP_WALK_DIRS = new Set(['node_modules', 'dist', 'build', '.artifacts', '.git'])

const LOCALE_OR_LOADER_HELPERS = new Set([
  'admin/test/support/catalogs.ts',
  'admin/test/support/asset-stub-hooks.mjs',
  'admin/test/support/ionic-loader.mjs',
])

const WHOLE_SOURCE_SCRIPTS = new Set([
  'scripts/lint-navigation-surfaces.mjs',
  'scripts/route-declarations.mjs',
  'scripts/lint-admin-first-load.mjs',
])

const REGISTERED_INVARIANT_UNIT_TESTS = new Set([
  'test/admin-menu-model.test.ts',
  'test/admin-overhaul-removals.test.ts',
  'test/centred-modal-a11y.test.ts',
  'test/entry-stage-ownership.test.ts',
  'test/finance-page-help.test.ts',
  'test/icon-library.test.ts',
  'test/identity-avatar-consistency.test.ts',
  'test/jsx-comment-text.test.ts',
  'test/knowledge-icon-consistency.test.ts',
  'test/mutation-feedback.test.ts',
  'test/navigation-gates.test.ts',
  'test/navigation-surfaces-total.test.ts',
  'test/overlay-portal.test.ts',
  'test/page-header-actions.test.ts',
  'test/query-key-invariants.test.ts',
  'test/route-back-labels.test.ts',
  'test/route-code-splitting.test.ts',
  'test/site-agent-pilot.test.ts',
])

const INVARIANT_TEST_NAME_PATTERN = /^test\/(?:route-declarations|design-system)(?:[-.].*)?\.test\.tsx?$/

export const GLOBAL_ADMIN_UNIT_TRIGGER_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'turbo.jsonc',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  '.npmrc',
  'scripts/admin-components.mjs',
  'admin/package.json',
  'admin/turbo.json',
  'admin/tsconfig*.json',
  'admin/vite*',
  'admin/scripts/run-tests.mjs',
  'admin/src/i18n/',
  'admin/test/support/',
  'packages/',
  'api/prisma/',
  'executor/pnpm-lock.yaml',
  'executor/packages/protocol/',
  'executor/packages/support/',
  'executor/packages/t3-session-source/',
  'executor/packaging/session-engine/',
  'executor/patches/t3-session/',
  'executor/src/t3-session/requests/',
]

const defaultIsFile = path => {
  try { return statSync(path).isFile() } catch { return false }
}

const defaultIsDir = path => {
  try { return statSync(path).isDirectory() } catch { return false }
}

const toPosix = value => String(value).replaceAll('\\', '/')

function matchesRepoPattern(filePath, pattern) {
  if (pattern.includes('*')) {
    return posix.matchesGlob(filePath, pattern.endsWith('/') ? `${pattern}**` : pattern)
  }
  if (pattern.endsWith('/')) return filePath === pattern.slice(0, -1) || filePath.startsWith(pattern)
  return filePath === pattern
}

/**
 * Memoizes local specifier resolution, parsed `{ directUi, localImports }` file metadata,
 * and Tarjan-SCC-resolved UI status so circular imports never poison the cache with `false`.
 */
export function createUiTestClassifier({
  readFile = path => readFileSync(path, 'utf8'),
  isFile = defaultIsFile,
} = {}) {
  const resolveCache = new Map()
  const parsedCache = new Map()
  const uiResultCache = new Map()

  const resolveLocal = (fromDir, specifier) => {
    const key = `${fromDir}\0${specifier}`
    if (resolveCache.has(key)) return resolveCache.get(key)
    const imported = resolve(fromDir, specifier)
    const stem = imported.replace(/\.[cm]?jsx?$/, '')
    const candidates = [imported, ...EXTENSIONS.map(ext => stem + ext)]
    const local = candidates.find(candidate => isFile(candidate)) ?? null
    resolveCache.set(key, local)
    return local
  }

  const parseSource = (source, filename) => {
    const directUi = UI_MARKERS.test(source) || UI_HARNESSES.test(source)
    const localImports = []
    if (filename) {
      const fromDir = dirname(resolve(filename))
      const seen = new Set()
      for (const match of source.matchAll(LOCAL_IMPORTS)) {
        const local = resolveLocal(fromDir, match[1])
        if (local && !seen.has(local)) {
          seen.add(local)
          localImports.push(local)
        }
      }
    }
    return { directUi, localImports }
  }

  const parseFile = resolvedPath => {
    const cached = parsedCache.get(resolvedPath)
    if (cached) return cached
    const parsed = parseSource(readFile(resolvedPath), resolvedPath)
    parsedCache.set(resolvedPath, parsed)
    return parsed
  }

  const isFileUi = filename => {
    const entry = resolve(filename)
    if (uiResultCache.has(entry)) return uiResultCache.get(entry)

    let nextIndex = 0
    const indices = new Map()
    const lowlink = new Map()
    const stack = []
    const onStack = new Set()

    const strongConnect = node => {
      const nodeIndex = nextIndex++
      indices.set(node, nodeIndex)
      lowlink.set(node, nodeIndex)
      stack.push(node)
      onStack.add(node)

      const { localImports } = parseFile(node)
      for (const dep of localImports) {
        if (uiResultCache.has(dep)) continue
        if (!indices.has(dep)) {
          strongConnect(dep)
          lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(dep)))
        } else if (onStack.has(dep)) {
          lowlink.set(node, Math.min(lowlink.get(node), indices.get(dep)))
        }
      }

      if (lowlink.get(node) === nodeIndex) {
        const members = []
        let member
        do {
          member = stack.pop()
          onStack.delete(member)
          members.push(member)
        } while (member !== node)

        const sccHasUi = members.some(memberPath => {
          const info = parsedCache.get(memberPath)
          return info.directUi || info.localImports.some(dep => uiResultCache.get(dep) === true)
        })
        for (const memberPath of members) {
          uiResultCache.set(memberPath, sccHasUi)
        }
      }
    }

    strongConnect(entry)
    return uiResultCache.get(entry) === true
  }

  const isUiTest = (source, filename) => {
    const parsed = parseSource(source, filename)
    if (parsed.directUi) return true
    return parsed.localImports.some(dep => isFileUi(dep))
  }

  return { isUiTest, isFileUi }
}

const defaultClassifier = createUiTestClassifier()

// Rendering through an imported fixture is still a UI test. Follow local source
// imports so moving a renderer into a helper cannot put it back into CI.
export const isUiTest = (source, filename) => defaultClassifier.isUiTest(source, filename)

export function selectTests(kind, globs) {
  if (kind !== 'unit' && kind !== 'ui') throw new Error(`Unknown test kind "${kind}"; use unit or ui`)
  if (!globs.length) throw new Error('Name the test globs to select from')
  const files = [...new Set(globs.flatMap((glob) => globSync(glob, { cwd: root })))].sort()
  return files.filter((file) => defaultClassifier.isFileUi(join(root, file)) === (kind === 'ui'))
}

function walkDirectoryFiles(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_WALK_DIRS.has(entry.name)) continue
    const fullPath = resolve(dir, entry.name)
    if (entry.isDirectory()) walkDirectoryFiles(fullPath, out)
    else if (entry.isFile()) out.push(fullPath)
  }
  return out
}

const graphCache = new Map()

function addGraphEdge(map, key, value) {
  if (!key || !value || key === value) return
  let set = map.get(key)
  if (!set) {
    set = new Set()
    map.set(key, set)
  }
  set.add(value)
}

function isInsideDir(targetPath, dirPath) {
  return targetPath === dirPath || targetPath.startsWith(dirPath + sep)
}

function stripQueryAndHash(specifier) {
  return specifier.split(/[?#]/)[0]
}

function resolveFileCandidate(basePath, knownFiles) {
  const clean = stripQueryAndHash(basePath)
  if (!clean) return null
  const stem = clean.replace(/\.[cm]?jsx?$/, '')
  const candidates = [clean, ...RESOLVE_EXTENSIONS.map(ext => stem + ext)]
  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) return candidate
  }
  if (!clean.includes(`${sep}node_modules${sep}`) && !clean.includes('/node_modules/')) {
    for (const candidate of candidates) {
      if (defaultIsFile(candidate)) return candidate
    }
  }
  return null
}

function unresolvedCandidates(basePath) {
  const clean = stripQueryAndHash(basePath)
  if (!clean) return []
  const stem = clean.replace(/\.[cm]?jsx?$/, '')
  return [...new Set([clean, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`].map(p => resolve(p)))]
}

/**
 * Builds and memoizes the forward/reverse module import graph, source-inspection
 * text-read edges, and tree-walker invariant registry across `admin/src` and
 * non-UI `admin/test` files.
 */
export function buildAdminUnitTestGraph({
  adminDir = root,
  repoRoot = resolve(adminDir, '..'),
  memoize = true,
} = {}) {
  const resolvedAdminDir = resolve(adminDir)
  const resolvedRepoRoot = resolve(repoRoot)
  const cacheKey = `${resolvedAdminDir}\0${resolvedRepoRoot}`
  if (memoize && graphCache.has(cacheKey)) return graphCache.get(cacheKey)

  const adminSrcDir = resolve(resolvedAdminDir, 'src')
  const adminTestDir = resolve(resolvedAdminDir, 'test')
  const adminPublicDir = resolve(resolvedAdminDir, 'public')
  const adminScriptsDir = resolve(resolvedAdminDir, 'scripts')

  const srcFiles = walkDirectoryFiles(adminSrcDir)
  const testDirFiles = walkDirectoryFiles(adminTestDir)
  const knownFiles = new Set([
    ...srcFiles,
    ...testDirFiles,
    ...walkDirectoryFiles(adminPublicDir),
    ...walkDirectoryFiles(adminScriptsDir),
  ])
  if (existsSync(resolvedAdminDir)) {
    for (const entry of readdirSync(resolvedAdminDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      if (entry.name === 'index.html' || /^vite.*\.(?:ts|mts|js|mjs)$/.test(entry.name)) {
        knownFiles.add(resolve(resolvedAdminDir, entry.name))
      }
    }
  }

  const sourceCache = new Map()
  const readCached = absPath => {
    const key = resolve(absPath)
    if (sourceCache.has(key)) return sourceCache.get(key)
    const content = readFileSync(key, 'utf8')
    sourceCache.set(key, content)
    return content
  }

  const isKnownOrFile = absPath => {
    const key = resolve(absPath)
    if (knownFiles.has(key)) return true
    if (key.includes(`${sep}node_modules${sep}`)) return false
    return defaultIsFile(key)
  }

  const classifier = createUiTestClassifier({ readFile: readCached, isFile: isKnownOrFile })

  const allTestAbs = testDirFiles.filter(file => /\.test\.tsx?$/.test(file)).sort()
  const unitTestAbs = []
  const uiTestAbs = []
  for (const absPath of allTestAbs) {
    if (classifier.isFileUi(absPath)) uiTestAbs.push(absPath)
    else unitTestAbs.push(absPath)
  }

  const unitTestAbsSet = new Set(unitTestAbs)
  const unitTestFiles = unitTestAbs.map(absPath => toPosix(relative(resolvedAdminDir, absPath))).sort()
  const uiTestFiles = uiTestAbs.map(absPath => toPosix(relative(resolvedAdminDir, absPath))).sort()
  const unitTestSet = new Set(unitTestFiles)
  const uiTestSet = new Set(uiTestFiles)

  const forwardImports = new Map()
  const reverseImports = new Map()
  const reverseTextReads = new Map()
  const directTreeWalker = new Map()

  const toRepoRel = absPath => toPosix(
    isInsideDir(absPath, resolvedAdminDir)
      ? `admin/${relative(resolvedAdminDir, absPath)}`
      : relative(resolvedRepoRoot, absPath),
  )

  const queue = [...srcFiles, ...unitTestAbs]
  const visited = new Set()

  while (queue.length > 0) {
    const file = resolve(queue.pop())
    if (visited.has(file)) continue
    visited.add(file)

    let source
    try {
      source = readCached(file)
    } catch {
      continue
    }

    const fromDir = dirname(file)
    const repoRel = toRepoRel(file)
    const insideSrc = isInsideDir(file, adminSrcDir)
    const insideTest = isInsideDir(file, adminTestDir)

    if (!insideSrc) {
      if (WHOLE_SOURCE_SCRIPTS.has(repoRel)
        || (!LOCALE_OR_LOADER_HELPERS.has(repoRel) && TREE_WALK_PATTERN.test(source))) {
        directTreeWalker.set(file, true)
      }
    }

    const importedSet = new Set()
    const recordImport = rawSpecifier => {
      const cleanSpec = stripQueryAndHash(rawSpecifier)
      if (!cleanSpec) return
      const target = resolveFileCandidate(resolve(fromDir, cleanSpec), knownFiles)
      if (target) {
        if (target.includes(`${sep}node_modules${sep}`)) return
        importedSet.add(target)
        addGraphEdge(forwardImports, file, target)
        addGraphEdge(reverseImports, target, file)
        if (!visited.has(target) && isInsideDir(target, resolvedRepoRoot)) {
          queue.push(target)
        }
      } else {
        for (const candidate of unresolvedCandidates(resolve(fromDir, cleanSpec))) {
          addGraphEdge(reverseImports, candidate, file)
        }
      }
    }

    for (const match of source.matchAll(LOCAL_IMPORTS)) recordImport(match[1])
    for (const match of source.matchAll(TEMPLATE_LOCAL_IMPORTS)) recordImport(match[1])

    if (insideTest) {
      const localBaseDirs = []
      const seenBaseDirs = new Set()
      const addBaseDir = dir => {
        if (defaultIsDir(dir) && !seenBaseDirs.has(dir)) {
          seenBaseDirs.add(dir)
          localBaseDirs.push(dir)
        }
      }

      for (const match of source.matchAll(TEMPLATE_PREFIXES)) {
        const prefix = match[1]
        const dirPart = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/') + 1) : ''
        if (!dirPart) continue
        if (dirPart.startsWith('./') || dirPart.startsWith('../')) {
          addBaseDir(resolve(fromDir, dirPart))
        } else if (dirPart.startsWith('admin/')) {
          addBaseDir(resolve(resolvedAdminDir, dirPart.slice('admin/'.length)))
        } else {
          addBaseDir(resolve(adminSrcDir, dirPart))
          addBaseDir(resolve(resolvedAdminDir, dirPart))
          addBaseDir(resolve(resolvedRepoRoot, dirPart))
        }
      }

      const searchRoots = [...localBaseDirs, adminSrcDir, resolvedAdminDir, resolvedRepoRoot]
      for (const match of source.matchAll(STRING_LITERAL_PATHS)) {
        const rawLit = match[1]
        if (!rawLit || rawLit.startsWith('/') || /^(?:https?|data|mailto):/i.test(rawLit)) continue
        const cleanLit = stripQueryAndHash(rawLit)
        if (!cleanLit) continue

        if (cleanLit.startsWith('./') || cleanLit.startsWith('../')) {
          const target = resolveFileCandidate(resolve(fromDir, cleanLit), knownFiles)
          if (target) {
            if (!target.includes(`${sep}node_modules${sep}`) && !importedSet.has(target)) {
              addGraphEdge(reverseTextReads, target, file)
            }
          } else if (/\.(?:tsx?|jsx?|mjs|cjs|json|css|html|rs|swift)$/.test(cleanLit)) {
            for (const candidate of unresolvedCandidates(resolve(fromDir, cleanLit))) {
              addGraphEdge(reverseTextReads, candidate, file)
            }
          }
          continue
        }

        const isCandidate = cleanLit.includes('/')
          || (localBaseDirs.length > 0 && /\.(?:tsx?|jsx?|mjs|cjs|json|css|html)$/.test(cleanLit))
        if (!isCandidate) continue

        for (const baseDir of searchRoots) {
          const relForBase = baseDir === resolvedRepoRoot && cleanLit.startsWith('admin/')
            ? resolve(resolvedAdminDir, cleanLit.slice('admin/'.length))
            : resolve(baseDir, cleanLit)
          const target = resolveFileCandidate(relForBase, knownFiles)
          if (target && !target.includes(`${sep}node_modules${sep}`)) {
            if (!importedSet.has(target)) addGraphEdge(reverseTextReads, target, file)
            break
          }
        }
      }
    }
  }

  const isTransitiveTreeWalker = startAbs => {
    const seen = new Set([startAbs])
    const stack = [startAbs]
    while (stack.length > 0) {
      const cur = stack.pop()
      if (directTreeWalker.get(cur)) return true
      for (const dep of forwardImports.get(cur) ?? []) {
        if (isInsideDir(dep, adminSrcDir) || dep.includes(`${sep}node_modules${sep}`)) continue
        if (!seen.has(dep)) {
          seen.add(dep)
          stack.push(dep)
        }
      }
    }
    return false
  }

  const treeWalkerTests = unitTestFiles.filter(rel => {
    if (REGISTERED_INVARIANT_UNIT_TESTS.has(rel) || INVARIANT_TEST_NAME_PATTERN.test(rel)) return true
    return isTransitiveTreeWalker(resolve(resolvedAdminDir, rel))
  })

  const reverseClosureCache = new Map()
  const unitDependentsForFile = absPath => {
    const resolved = resolve(absPath)
    const cached = reverseClosureCache.get(resolved)
    if (cached) return cached

    const runtimeQueue = []
    const runtimeSeen = new Set()
    const enqueue = candidate => {
      const target = resolve(candidate)
      if (!runtimeSeen.has(target)) {
        runtimeSeen.add(target)
        runtimeQueue.push(target)
      }
    }

    enqueue(resolved)
    for (const textReader of reverseTextReads.get(resolved) ?? []) {
      enqueue(textReader)
    }

    const matched = []
    while (runtimeQueue.length > 0) {
      const cur = runtimeQueue.shift()
      if (unitTestAbsSet.has(cur)) {
        matched.push(toPosix(relative(resolvedAdminDir, cur)))
      }
      for (const importer of reverseImports.get(cur) ?? []) {
        enqueue(importer)
      }
    }
    const result = [...new Set(matched)].sort()
    reverseClosureCache.set(resolved, result)
    return result
  }

  const findReverseDependentUnitTests = changedAbsList => {
    const matched = new Set()
    for (const changedAbs of changedAbsList) {
      for (const dep of unitDependentsForFile(changedAbs)) matched.add(dep)
    }
    return [...matched].sort()
  }

  const graph = {
    adminDir: resolvedAdminDir,
    repoRoot: resolvedRepoRoot,
    knownFiles,
    unitTestFiles,
    uiTestFiles,
    unitTestSet,
    uiTestSet,
    forwardImports,
    reverseImports,
    reverseTextReads,
    treeWalkerTests,
    classifier,
    findReverseDependentUnitTests,
  }
  if (memoize) graphCache.set(cacheKey, graph)
  return graph
}

function normalizeChangedPath(rawFile, adminDir, repoRoot) {
  let trimmed = String(rawFile ?? '').trim()
  if (!trimmed) return ''
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(trimmed) && existsSync(dirname(trimmed))) {
    const abs = resolve(trimmed)
    if (isInsideDir(abs, adminDir)) return `admin/${toPosix(relative(adminDir, abs))}`
    if (isInsideDir(abs, repoRoot)) return toPosix(relative(repoRoot, abs))
  }
  let normalized = toPosix(trimmed).replace(/^(?:\.\/)+/, '')
  if (normalized.startsWith('/')) normalized = normalized.slice(1)
  if (/^(?:src|test|e2e|public|scripts)\//.test(normalized) || normalized === 'index.html') {
    return `admin/${normalized}`
  }
  return normalized
}

function isPureDocFile(filePath) {
  if (filePath === 'AGENTS.md' || filePath.startsWith('docs/') || filePath.startsWith('memory/')) return true
  return filePath.endsWith('.md') && !/(?:^|\/)(?:test|tests|fixtures|__fixtures__)\//.test(filePath)
}

function isKnownAdminNonSrcOrTestFile(filePath) {
  return filePath.startsWith('admin/public/')
    || filePath === 'admin/index.html'
    || /^admin\/scripts\/[^/]+\.test\.mjs$/.test(filePath)
    || filePath === 'admin/scripts/check-bundle-budget.mjs'
    || filePath === 'admin/scripts/precompress-dist.mjs'
    || filePath === 'admin/scripts/native-admin-bundle.mjs'
    || filePath === 'admin/scripts/native-admin-archive.mjs'
}

/**
 * Selects the non-UI unit test files affected by `changedFiles` using the reverse-import
 * graph, source-inspection edges, tree-walker invariants, and global fail-safe triggers.
 */
export function selectAffectedUnitTests({
  changedFiles,
  adminDir = root,
  repoRoot,
  memoize = true,
} = {}) {
  if (!Array.isArray(changedFiles)) {
    throw new TypeError('changedFiles must be an array of repository-relative file paths')
  }

  const resolvedAdminDir = resolve(adminDir)
  const resolvedRepoRoot = resolve(repoRoot ?? resolve(resolvedAdminDir, '..'))
  const graph = buildAdminUnitTestGraph({
    adminDir: resolvedAdminDir,
    repoRoot: resolvedRepoRoot,
    memoize,
  })

  const normalized = [...new Set(
    changedFiles.map(file => normalizeChangedPath(file, resolvedAdminDir, resolvedRepoRoot)).filter(Boolean),
  )].sort()

  if (normalized.length === 0) {
    return { mode: 'scoped', testFiles: [], reason: 'no changed files' }
  }

  const globalHits = normalized.filter(file =>
    GLOBAL_ADMIN_UNIT_TRIGGER_PATHS.some(pattern => matchesRepoPattern(file, pattern)),
  )
  if (globalHits.length > 0) {
    return {
      mode: 'all',
      testFiles: [...graph.unitTestFiles],
      reason: `global input changed: ${globalHits.slice(0, 3).join(', ')}`,
    }
  }

  const relevant = normalized.filter(file =>
    file !== 'admin/e2e' && !file.startsWith('admin/e2e/') && !isPureDocFile(file),
  )
  if (relevant.length === 0) {
    return {
      mode: 'scoped',
      testFiles: [],
      reason: 'only non-unit inputs (admin/e2e or docs) changed',
    }
  }

  const selected = new Set()
  const changedAbsPaths = []
  let touchesAdminSrc = false

  for (const filePath of relevant) {
    if (filePath.startsWith('admin/src/')) {
      touchesAdminSrc = true
      changedAbsPaths.push(resolve(resolvedAdminDir, filePath.slice('admin/'.length)))
      continue
    }

    if (filePath.startsWith('admin/test/')) {
      const adminRel = filePath.slice('admin/'.length)
      const absPath = resolve(resolvedAdminDir, adminRel)
      if (/\.test\.tsx?$/.test(adminRel)) {
        if (graph.unitTestSet.has(adminRel)) {
          selected.add(adminRel)
          changedAbsPaths.push(absPath)
        } else if (!graph.uiTestSet.has(adminRel)) {
          return {
            mode: 'all',
            testFiles: [...graph.unitTestFiles],
            reason: `unclassified admin test path changed: ${filePath}`,
          }
        }
        continue
      }
      changedAbsPaths.push(absPath)
      continue
    }

    if (filePath.startsWith('admin/')) {
      if (isKnownAdminNonSrcOrTestFile(filePath)) {
        changedAbsPaths.push(resolve(resolvedAdminDir, filePath.slice('admin/'.length)))
        continue
      }
      return {
        mode: 'all',
        testFiles: [...graph.unitTestFiles],
        reason: `uncategorized admin input changed: ${filePath}`,
      }
    }

    changedAbsPaths.push(resolve(resolvedRepoRoot, filePath))
  }

  for (const dependent of graph.findReverseDependentUnitTests(changedAbsPaths)) {
    selected.add(dependent)
  }

  if (touchesAdminSrc) {
    for (const walker of graph.treeWalkerTests) {
      selected.add(walker)
    }
  }

  const testFiles = [...selected].sort()
  return {
    mode: 'scoped',
    testFiles,
    reason: touchesAdminSrc
      ? `reverse-import dependents plus ${graph.treeWalkerTests.length} tree-walker invariant test(s)`
      : 'direct and reverse-import affected unit tests',
  }
}

export function parseRunTestsArgs(argv) {
  const [kind, ...rest] = argv
  if (kind !== 'unit' && kind !== 'ui') {
    throw new Error(`Unknown test kind "${kind}"; use unit or ui`)
  }

  const globs = []
  let changedFiles
  let components
  let list = false

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (token === '--list') {
      list = true
    } else if (token.startsWith('--changed-files=')) {
      const value = token.slice('--changed-files='.length)
      changedFiles = [...(changedFiles ?? []), ...value.split(',').filter(Boolean)]
    } else if (token === '--changed-files') {
      index += 1
      if (index >= rest.length) throw new Error('--changed-files requires a comma-separated file list')
      changedFiles = [...(changedFiles ?? []), ...rest[index].split(',').filter(Boolean)]
    } else if (token.startsWith('--component=')) {
      const value = token.slice('--component='.length)
      components = [...(components ?? []), ...value.split(',').filter(Boolean)]
    } else if (token === '--component') {
      index += 1
      if (index >= rest.length) throw new Error('--component requires a component id')
      components = [...(components ?? []), ...rest[index].split(',').filter(Boolean)]
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown option "${token}"`)
    } else {
      globs.push(token)
    }
  }

  if ((changedFiles !== undefined || components !== undefined) && kind !== 'unit') {
    throw new Error('--changed-files and --component are supported only for the "unit" test kind')
  }

  return { kind, globs, changedFiles, components, list }
}

async function resolveCliFiles(options) {
  if (options.components !== undefined) {
    if (options.components.length === 0) {
      throw new Error('--component requires at least one component id')
    }
    const { listAdminComponentTestFiles } = await import(
      pathToFileURL(resolve(root, '..', 'scripts/admin-components.mjs')).href
    )
    const files = new Set()
    for (const componentId of options.components) {
      for (const file of listAdminComponentTestFiles(componentId, root)) files.add(file)
    }
    if (options.globs.length > 0) {
      const globSet = new Set(selectTests('unit', options.globs).map(toPosix))
      return { files: [...files].filter(file => globSet.has(file)).sort(), allowEmpty: false, reason: 'component filter' }
    }
    return { files: [...files].sort(), allowEmpty: false, reason: `component(s): ${options.components.join(', ')}` }
  }

  if (options.changedFiles !== undefined) {
    const selection = selectAffectedUnitTests({ changedFiles: options.changedFiles, adminDir: root })
    let files = selection.testFiles
    if (options.globs.length > 0) {
      const globSet = new Set(selectTests('unit', options.globs).map(toPosix))
      files = files.filter(file => globSet.has(file))
    }
    return { files, allowEmpty: true, reason: selection.reason }
  }

  return {
    files: selectTests(options.kind, options.globs),
    allowEmpty: false,
    reason: options.globs.join(', '),
  }
}

async function runCli() {
  const options = parseRunTestsArgs(process.argv.slice(2))
  const { files, allowEmpty, reason } = await resolveCliFiles(options)
  if (options.list) {
    if (files.length > 0) process.stdout.write(`${files.join('\n')}\n`)
    process.exit(0)
  }
  if (!files.length) {
    if (allowEmpty) {
      process.stdout.write(`run-tests: 0 ${options.kind} tests affected (${reason}); skipping.\n`)
      process.exit(0)
    }
    throw new Error(`No ${options.kind} tests matched: ${options.globs.join(', ')}`)
  }
  const child = spawn(process.execPath, [
    '--test', '--experimental-test-isolation=none', '--import', 'tsx', '--import', CATALOG_SETUP,
    ...(options.kind === 'ui' ? ['--import', UI_SETUP] : []),
    ...files,
  ], { cwd: root, stdio: 'inherit', windowsHide: true })
  child.on('close', (code, signal) => process.exit(signal ? 1 : code ?? 1))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
