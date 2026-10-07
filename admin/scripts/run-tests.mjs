// Run the admin's node:test files of one kind.
//
//   node scripts/run-tests.mjs unit <globs…>  — files that render nothing (`test`, run by CI)
//   node scripts/run-tests.mjs ui <globs…>    — files that render components (`test:ui`, manual)
//
// A UI test renders React — into a jsdom document or through react-dom's server
// or client renderer — or loads a support harness that does. They stay in the
// tree and run on demand; CI's unit suite leaves them out. The globs stay in
// package.json so `pnpm lint:test-globs` still sees what the scripts cover.
import { spawn } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const UI_MARKERS = /from '(jsdom|react-dom\/server|react-dom\/client)'|support\/phone-navigation-viewport-harness/

export const isUiTest = (source) => UI_MARKERS.test(source)

export function selectTests(kind, globs) {
  if (kind !== 'unit' && kind !== 'ui') throw new Error(`Unknown test kind "${kind}"; use unit or ui`)
  if (!globs.length) throw new Error('Name the test globs to select from')
  const files = [...new Set(globs.flatMap((glob) => globSync(glob, { cwd: root })))].sort()
  return files.filter((file) => isUiTest(readFileSync(join(root, file), 'utf8')) === (kind === 'ui'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [kind, ...globs] = process.argv.slice(2)
  const files = selectTests(kind, globs)
  const child = spawn(process.execPath, [
    '--test', '--experimental-test-isolation=none', '--import', 'tsx', ...files,
  ], { cwd: root, stdio: 'inherit' })
  child.on('close', (code, signal) => process.exit(signal ? 1 : code ?? 1))
}
