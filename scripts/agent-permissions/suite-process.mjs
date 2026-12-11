import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

export async function waitForFile(path, subject) {
  let stopped
  subject.done.then(() => { stopped = new Error('Subject exited before creating ' + basename(path)) },
    error => { stopped = error })
  const deadline = Date.now() + 600_000
  while (!existsSync(path)) {
    if (stopped) throw stopped
    assert.ok(Date.now() < deadline, 'Timed out awaiting ' + basename(path))
    await delay(100)
  }
}

// One process per fixture keeps model configuration, environment and global listeners isolated.
export function startProcess(executable, args, env, log, { cwd = process.cwd(), exitCodes = [0] } = {}) {
  const fd = openSync(log, 'wx')
  let child
  try {
    child = spawn(executable, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true,
      timeout: 25 * 60_000, killSignal: 'SIGKILL' })
  } finally {
    closeSync(fd)
  }
  const done = once(child, 'close').then(([code, signal]) => {
    assert.ok(exitCodes.includes(code), `${basename(log)} exited with ${code ?? signal}`)
  })
  // A sibling observer can fail while the parent is waiting for a checkpoint.
  done.catch(() => {})
  return { done, pid: child.pid, stop: () => child.kill('SIGKILL') }
}

export function startNode(args, env, log, options) {
  return startProcess(process.execPath, args, env, log, options)
}

export function startTest(file, env, log, preloads = []) {
  const child = startNode([...preloads, '--test', '--test-isolation=none', '--test-concurrency=1',
    '--test-reporter=tap', file], env, log)
  const done = child.done.then(() => {
    const tap = readFileSync(log, 'utf8')
    assert.match(tap, /^# pass [1-9]\d*\r?$/m, 'No passing subtest in ' + log)
    for (const status of ['fail', 'cancelled', 'skipped', 'todo']) {
      assert.match(tap, new RegExp('^# ' + status + ' 0\\r?$', 'm'), 'Incomplete TAP in ' + log)
    }
  })
  done.catch(() => {})
  return { ...child, done }
}
