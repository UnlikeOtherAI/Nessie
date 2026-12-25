// node grade.mjs <task> base|accepted|<run name> — runs the held-back checks of a coding task.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { cloneTree, git, kit, sandboxed, taskById, work } from './lib.mjs'

const [id, subject] = process.argv.slice(2)
const task = taskById(id)
const tree = `${id}-${subject}`
const cwd = join(work, 'grading', tree)
cloneTree(join(work, 'snap', id), cwd)
const held = task.tests.flatMap(({ cwd: dir, files }) => files.map((file) => join(dir, file)))
const apply = (patch) => { if (patch.length) git(['apply', '--whitespace=nowarn', '-'], { cwd, input: patch }) }
if (subject === 'accepted') {
  const paths = git(['diff', '--name-only', task.base, task.accepted]).toString().trim().split('\n')
    .filter((path) => !/^(docs|admin\/release-notes)\//.test(path))
  apply(git(['diff', '--binary', task.base, task.accepted, '--', ...paths]))
} else if (subject !== 'base') {
  apply(readFileSync(join(work, 'runs', subject, 'change.patch')))
}
// The accepted change's own tests, then checks written for this kit, replace whatever the run left there.
for (const path of held) {
  mkdirSync(join(cwd, dirname(path)), { recursive: true })
  writeFileSync(join(cwd, path), git(['show', `${task.accepted}:${path}`]))
}
const extra = join(kit, 'checks', id)
if (existsSync(extra)) cpSync(extra, cwd, { recursive: true })
const extras = existsSync(extra) ? readdirSync(extra, { recursive: true }).filter((path) => /\.test\.m?ts$/.test(path)) : []
cpSync(join(kit, 'build-packages.mjs'), join(cwd, '.eval/build-packages.mjs'))
const built = sandboxed(tree, ['node', '.eval/build-packages.mjs'])
const suites = [
  ...task.tests.map(({ cwd: dir, files }) => ({ dir, files })),
  ...extras.map((path) => {
    const dir = task.tests.map((suite) => suite.cwd).find((prefix) => path.startsWith(`${prefix}/`)) ?? '.'
    return { dir, files: [dir === '.' ? path : path.slice(dir.length + 1)] }
  }),
]
const results = suites.map(({ dir, files }) => {
  const run = sandboxed(tree, ['node', '--test', '--test-force-exit', '--test-reporter=tap', '--import', 'tsx', ...files], dir)
  const count = (key) => Number(new RegExp(`^# ${key} (\\d+)`, 'm').exec(run.stdout)?.[1] ?? -1)
  return { dir, files, status: run.status, pass: count('pass'), fail: count('fail'), skipped: count('skipped'),
    failed: [...run.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((match) => match[1]),
    output: run.status ? (run.stdout + run.stderr).slice(-6000) : '' }
})
const report = { task: id, subject, build: built.status, passed: built.status === 0 && results.every((item) => item.status === 0), results }
mkdirSync(join(work, 'grades'), { recursive: true })
writeFileSync(join(work, 'grades', `${id}-${subject}.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ...report, results: results.map(({ output, ...rest }) => rest) }, null, 1))
