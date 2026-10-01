import { spawn } from 'node:child_process'

/** Test-only process lifetime; this supplies no fixture, source or admission. */
export const runBoundedNodeProof = (
  args: readonly string[],
  input: { env: NodeJS.ProcessEnv; timeoutMs: number; killGraceMs?: number },
): Promise<void> => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [...args], {
    stdio: 'inherit', detached: process.platform !== 'win32', env: input.env,
  })
  let expired = false, closed = false, forced = false, settled = false
  let exitCode: number | null = null
  let escalation: ReturnType<typeof setTimeout> | undefined
  let closeDeadline: ReturnType<typeof setTimeout> | undefined
  const finish = (error?: Error) => {
    if (settled) return
    settled = true
    clearTimeout(timer); clearTimeout(escalation); clearTimeout(closeDeadline)
    if (error) reject(error)
    else resolve()
  }
  const finishClosed = () => {
    if (!closed || (expired && !forced)) return
    if (expired) finish(new Error('The fixed proof child exceeded its bounded deadline and was terminated.'))
    else if (exitCode === 0) finish()
    else finish(new Error('The fixed proof child failed; its original test output is preserved.'))
  }
  const killGroup = (signal: NodeJS.Signals) => {
    if (!child.pid) return
    try { process.kill(-child.pid, signal) } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ESRCH') {
        finish(new Error('The owned proof process group could not be terminated.'))
      }
    }
  }
  const afterForce = () => {
    clearTimeout(closeDeadline)
    forced = true
    finishClosed()
    if (!settled) closeDeadline = setTimeout(() => {
      finish(new Error('The terminated proof child did not close; native shutdown is unconfirmed.'))
    }, 5_000)
  }
  const timer = setTimeout(() => {
    expired = true
    if (!child.pid) return finish(new Error('The fixed proof child did not start before its deadline.'))
    if (process.platform === 'win32') {
      // Kill the tree in one native operation before its parent can disappear.
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      killer.once('error', () => finish(new Error('The owned Windows proof tree could not be terminated.')))
      killer.once('close', (code) => {
        if (code !== 0) finish(new Error('The owned Windows proof tree could not be terminated.'))
        else afterForce()
      })
      closeDeadline = setTimeout(() => {
        killer.kill()
        finish(new Error('The Windows proof tree shutdown exceeded its bounded deadline.'))
      }, 5_000)
    } else {
      killGroup('SIGTERM')
      // Keep this escalation even when the direct child closes first: its
      // detached process group may still contain a stubborn descendant.
      escalation = setTimeout(() => { killGroup('SIGKILL'); afterForce() }, input.killGraceMs ?? 1_000)
    }
  }, input.timeoutMs)
  child.once('error', () => finish(new Error('The fixed proof child could not start.')))
  child.once('close', (code) => { closed = true; exitCode = code; finishClosed() })
})
