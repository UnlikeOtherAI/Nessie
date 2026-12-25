import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const kit = dirname(fileURLToPath(import.meta.url))
export const repo = resolve(kit, '../../..')
/**
 * Work area. Outside every Nessie checkout and outside the home folder, which a run cannot read,
 * and on the same APFS volume as the pnpm store so that copies are clones.
 */
export const work = resolve(process.env.EFFORT_EVAL_HOME ?? '/Users/Shared/nessie-effort-eval')
export const codexBinary = execFileSync('which', ['codex']).toString().trim()
export const efforts = ['low', 'medium', 'high', 'xhigh']
export const tasks = JSON.parse(readFileSync(join(kit, 'tasks.json'), 'utf8'))
export const taskById = (id) => {
  const task = tasks.find((item) => item.id === id)
  if (!task) throw new Error(`Unknown task ${id}`)
  return task
}

export const git = (args, options = {}) =>
  execFileSync('git', args, { cwd: repo, maxBuffer: 1 << 30, ...options })

/** The path a model sees must not name the setting it runs at. */
export const treeName = (run) => `t${createHash('sha256').update(run).digest('hex').slice(0, 10)}`
const siblings = (tree) => tasks
  .flatMap(({ id }) => efforts.flatMap((effort) => [1, 2, 3].map((attempt) => treeName(`${id}-${effort}-${attempt}`))))
  .filter((name) => name !== tree)

const codexConfig = (tree, area) => `web_search = "disabled"
approval_policy = "never"
default_permissions = "eval"

[features]
apps = false
memories = false
goals = false
plugins = false
hooks = false
browser_use = false
computer_use = false
multi_agent_v2 = false

[agents]
enabled = false

[permissions.eval.filesystem]
":root" = "read"
"${homedir()}" = "none"
"/Volumes" = "none"
"/private/tmp" = "none"
"/private/var/folders" = "none"
${['snap', 'runs', 'grades', 'gold', 'codex', ...(area === 'wt' ? ['grading'] : ['wt'])].map((dir) => `"${join(work, dir)}" = "none"`).join('\n')}
${area === 'wt' ? siblings(tree).map((name) => `"${join(work, 'wt', name)}" = "none"`).join('\n') : ''}
":tmpdir" = "write"

[permissions.eval.filesystem.":project_roots"]
"." = "write"

[permissions.eval.network]
enabled = false
`

/** A Codex home with the sign-in and nothing else: no instructions, memories, plugins or old sessions. */
export const codexEnv = (tree, area = 'wt') => {
  const home = join(work, area, tree, '.eval/home')
  const codexHome = join(work, 'codex', tree)
  const tmp = join(work, area, tree, '.eval/tmp')
  for (const dir of [home, codexHome, tmp]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(codexHome, 'config.toml'), codexConfig(tree, area))
  if (!existsSync(join(codexHome, 'auth.json'))) {
    execFileSync('ln', ['-sf', join(homedir(), '.codex/auth.json'), join(codexHome, 'auth.json')])
  }
  const { LANG, USER, SHELL } = process.env
  // tools/bin holds copies of node and pnpm; the originals live in the home folder.
  return { PATH: `${join(work, 'tools/bin')}:/usr/bin:/bin:/usr/sbin:/sbin`, LANG, USER, SHELL, HOME: home, CODEX_HOME: codexHome, TMPDIR: tmp,
    GIT_CONFIG_GLOBAL: '/dev/null', DATABASE_URL: '' }
}

/** Run a check inside the sandbox. Graded trees sit apart because one of them holds the accepted change. */
export const sandboxed = (tree, args, cwd = '.') => spawnSync(codexBinary,
  ['sandbox', '-P', 'eval', '-C', join(work, 'grading', tree), '--', 'sh', '-c', 'cd "$0" && exec "$@"', cwd, ...args],
  { cwd: join(work, 'grading', tree), env: codexEnv(tree, 'grading'), encoding: 'utf8', maxBuffer: 1 << 28, timeout: 600_000 })

export const cloneTree = (from, to) => {
  execFileSync('rm', ['-rf', to])
  mkdirSync(dirname(to), { recursive: true })
  execFileSync('cp', ['-Rc', from, to])
}
