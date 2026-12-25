// node run.mjs <task> <effort> [attempt] — one paid run. Never start more than two at once.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cloneTree, codexBinary, codexEnv, efforts, git, kit, taskById, treeName, work } from './lib.mjs'

const MODEL = 'gpt-6.2-sol'
const [id, effort, attempt = '1'] = process.argv.slice(2)
if (!efforts.includes(effort)) throw new Error('Effort must be low, medium, high or xhigh')
const task = taskById(id)
const name = `${id}-${effort}-${attempt}`
const out = join(work, 'runs', name)
if (existsSync(join(out, 'result.json'))) throw new Error(`${name} already ran`)
mkdirSync(out, { recursive: true })
const tree = treeName(name)
const cwd = join(work, 'wt', tree)
cloneTree(join(work, 'snap', id), cwd)
const env = codexEnv(tree)
const brief = readFileSync(join(kit, `tasks/${id}.md`), 'utf8')
  + readFileSync(join(kit, `tasks/environment${task.kind === 'review' ? '-review' : ''}.md`), 'utf8')

const events = openSync(join(out, 'events.jsonl'), 'w')
const started = Date.now()
const child = spawn(codexBinary, ['exec', '--json', '--strict-config', '-m', MODEL,
  '-c', `model_reasoning_effort="${effort}"`, '-c', 'service_tier="default"',
  '-C', cwd, '-o', join(out, 'final.md'), '-'], { cwd, env, stdio: ['pipe', events, 'pipe'] })
let stderr = ''
child.stderr.on('data', (chunk) => { stderr += chunk })
child.stdin.end(brief)
const code = await new Promise((done) => child.on('close', done))
closeSync(events)
const lines = readFileSync(join(out, 'events.jsonl'), 'utf8').trim().split('\n').flatMap((line) => {
  try { return [JSON.parse(line)] } catch { return [] }
})
const usage = lines.filter((line) => line.type === 'turn.completed').map((line) => line.usage)
git(['add', '-A', '-N'], { cwd })
writeFileSync(join(out, 'change.patch'), git(['diff', '--binary', 'HEAD'], { cwd }))
writeFileSync(join(out, 'stderr.txt'), stderr)
writeFileSync(join(out, 'result.json'), JSON.stringify({
  task: id, effort, attempt, model: MODEL, tree, exitCode: code, wallSeconds: Math.round((Date.now() - started) / 1000),
  thread: lines.find((line) => line.type === 'thread.started')?.thread_id, usage,
  commands: lines.filter((line) => line.type === 'item.completed' && line.item?.type === 'command_execution').length,
}, null, 2))
console.log(readFileSync(join(out, 'result.json'), 'utf8'))
