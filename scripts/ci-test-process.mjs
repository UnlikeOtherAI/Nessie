// Bounded test/build children, including descendants that keep failed fixtures alive.
import { spawn } from 'node:child_process'
import { withoutFixtureEnvironment } from './protected-test-environment.mjs'

export function testDeadline(env) {
  if (env.CI_TEST_TIMEOUT_MS === undefined) return 30 * 60_000
  if (!/^[0-9]+$/.test(env.CI_TEST_TIMEOUT_MS)) throw new Error('Invalid CI test process deadline.')
  const value = Number(env.CI_TEST_TIMEOUT_MS)
  if (!Number.isSafeInteger(value) || value < 100 || value > 60 * 60_000) throw new Error('Invalid CI test process deadline.')
  return value
}

export function testProcess(command, arguments_, { env, cwd, shell = false, capture = false,
  timeoutMs = testDeadline(env), label = 'Test process', spawnChild = spawn }) {
  return new Promise((done, fail) => {
    const child = spawnChild(command, arguments_, {
      cwd, env, shell, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      // POSIX descendants get an owned group. cmd.exe children are explicitly
      // terminated with taskkill /T; detached Windows test windows are forbidden.
      detached: process.platform !== 'win32', windowsHide: true,
    })
    let output = '', expired = false, escalation
    const stop = (signal) => {
      if (!child.pid) return
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          env: withoutFixtureEnvironment(env), stdio: 'ignore', windowsHide: true,
        })
        killer.on('error', () => { child.kill(signal) })
      } else {
        try { process.kill(-child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') child.kill(signal) }
      }
    }
    const timer = setTimeout(() => {
      expired = true
      stop('SIGTERM')
      escalation = setTimeout(() => stop('SIGKILL'), 1_000)
    }, timeoutMs)
    const cleanup = () => { clearTimeout(timer); clearTimeout(escalation) }
    if (capture) child.stdout.on('data', (chunk) => { output += chunk })
    child.once('error', () => { cleanup(); fail(new Error(`${label} failed to start.`)) })
    child.once('close', (code, signal) => {
      if (expired) stop('SIGKILL')
      cleanup()
      if (expired) fail(new Error(`${label} exceeded its process deadline.`))
      else if (code !== 0 || signal) fail(new Error(`${label} failed (${signal ?? code}).`))
      else done(output)
    })
  })
}
