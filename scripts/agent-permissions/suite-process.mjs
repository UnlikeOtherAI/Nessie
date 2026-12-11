import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { once } from 'node:events'

// One process per fixture keeps model configuration, environment and global listeners isolated.
export function startNode(args, env, log, cwd = process.cwd()) {
  const fd = openSync(log, 'wx')
  let child
  try {
    child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true,
      timeout: 25 * 60_000, killSignal: 'SIGKILL' })
  } finally {
    closeSync(fd)
  }
  const done = once(child, 'close').then(([code, signal]) => {
    assert.equal(code, 0, `${basename(log)} exited with ${code ?? signal}`)
  })
  // A sibling observer can fail while the parent is waiting for a checkpoint.
  done.catch(() => {})
  return { done, stop: () => child.kill('SIGKILL') }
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
