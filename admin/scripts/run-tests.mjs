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

// Rendering through an imported fixture is still a UI test. Follow local source
// imports so moving a renderer into a helper cannot put it back into CI.
export const isUiTest = (source, filename, seen = new Set()) => {
  if (UI_MARKERS.test(source) || UI_HARNESSES.test(source)) return true
  if (!filename || seen.has(filename)) return false
  seen.add(filename)
  for (const match of source.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)['"](\.\.?\/[^'"]+)['"]/g)) {
    const imported = resolve(dirname(filename), match[1])
    const stem = imported.replace(/\.[cm]?jsx?$/, '')
    const candidates = [imported, ...['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx'].map(ext => stem + ext)]
    const local = candidates.find(path => { try { return statSync(path).isFile() } catch { return false } })
    if (local && !seen.has(local) && isUiTest(readFileSync(local, 'utf8'), local, seen)) return true
  }
  return false
}

export function selectTests(kind, globs) {
  if (kind !== 'unit' && kind !== 'ui') throw new Error(`Unknown test kind "${kind}"; use unit or ui`)
  if (!globs.length) throw new Error('Name the test globs to select from')
  const files = [...new Set(globs.flatMap((glob) => globSync(glob, { cwd: root })))].sort()
  return files.filter((file) => isUiTest(readFileSync(join(root, file), 'utf8'), join(root, file)) === (kind === 'ui'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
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
