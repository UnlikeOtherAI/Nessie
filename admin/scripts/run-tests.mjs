// Run the admin's node:test files of one kind.
//
//   node scripts/run-tests.mjs unit <globs…>  — files that render nothing (`test`, run by CI)
//   node scripts/run-tests.mjs ui <globs…>    — files that render components (`test:ui`, manual)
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
import { globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const UI_SETUP = './test/support/ui-setup.ts'
const CATALOG_SETUP = './test/support/catalog-setup.ts'
const UI_MARKERS = /from '(jsdom|react-dom\/server|react-dom\/client)'/
const UI_HARNESSES = /support\/phone-navigation-viewport-harness|deep-water-render-fixture/
const LOCAL_IMPORTS = /\b(?:from\s*|import\s*(?:\(\s*)?)['"](\.\.?\/[^'"]+)['"]/g
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx']

const defaultIsFile = path => {
  try { return statSync(path).isFile() } catch { return false }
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, ...globs] = process.argv.slice(2)
  const files = selectTests(kind, globs)
  if (!files.length) throw new Error(`No ${kind} tests matched: ${globs.join(', ')}`)
  const child = spawn(process.execPath, [
    '--test', '--experimental-test-isolation=none', '--import', 'tsx', '--import', CATALOG_SETUP,
    ...(kind === 'ui' ? ['--import', UI_SETUP] : []),
    ...files,
  ], { cwd: root, stdio: 'inherit' })
  child.on('close', (code, signal) => process.exit(signal ? 1 : code ?? 1))
}
