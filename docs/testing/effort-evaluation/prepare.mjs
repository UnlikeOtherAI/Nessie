// node prepare.mjs <task> — an installed, history-free snapshot of the task's base commit.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { git, kit, repo, taskById, work } from './lib.mjs'

const task = taskById(process.argv[2])
const target = join(work, 'snap', task.id)
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
const run = (file, args) => execFileSync(file, args, { cwd: target, stdio: ['ignore', 'ignore', 'inherit'] })
const unpack = (archive, dir) => execFileSync('tar', ['x', '-C', dir], { input: archive })
const submodule = (commit) => git(['ls-tree', commit, 'executor']).toString().split(/\s+/)[2]
const populate = (commit) => {
  unpack(git(['archive', commit]), target)
  const executor = join(target, 'executor')
  mkdirSync(executor, { recursive: true })
  const modules = join(git(['rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim(), 'modules/executor')
  unpack(execFileSync('git', [`--git-dir=${modules}`, 'archive', submodule(commit)], { cwd: repo, maxBuffer: 1 << 30 }), executor)
}
const commit = (message) => {
  run('git', ['add', '-A'])
  run('git', ['-c', 'user.name=eval', '-c', 'user.email=eval@example.com', 'commit', '-q', '--no-verify', '-m', message])
}

populate(task.base)
run('git', ['init', '-q', '-b', 'main'])
commit('Base')
if (task.kind === 'review') {
  // The candidate is the only other commit, so its diff is HEAD~1..HEAD.
  for (const entry of git(['ls-files', '--with-tree=HEAD'], { cwd: target }).toString().trim().split('\n')) {
    if (entry) rmSync(join(target, entry), { force: true })
  }
  populate(task.candidate)
  commit('Candidate change')
}
run('pnpm', ['install', '--prefer-offline', '--frozen-lockfile', '--ignore-scripts', '--silent'])
run('pnpm', ['--silent', 'prisma:generate'])
mkdirSync(join(target, '.eval'), { recursive: true })
copyFileSync(join(kit, 'build-packages.mjs'), join(target, '.eval/build-packages.mjs'))
run('node', ['.eval/build-packages.mjs'])
if (existsSync(join(target, 'packages/wireframes/build.mjs'))) run('pnpm', ['--silent', '--filter', '@nessie/wireframes', 'build'])
// This package is generated from T3 Code's source. Reuse a built copy made from the same selection.
const generated = join(target, 'executor/packages/t3-session-source')
if (existsSync(join(generated, 'selection.json'))) {
  const key = createHash('sha1').update(readFileSync(join(generated, 'selection.json'))).digest('hex').slice(0, 8)
  cpSync(join(work, 'generated', key, 'dist'), join(generated, 'dist'), { recursive: true })
}
run('sh', ['-c', 'echo .eval >> .git/info/exclude'])
console.log(target, execFileSync('git', ['status', '--short'], { cwd: target }).toString().slice(0, 400))
