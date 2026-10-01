import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { runBoundedNodeProof } from './helpers/bounded-proof-process.js'

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true } catch { return false }
}
const waitFor = async (condition: () => Promise<boolean>, description: string) => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await condition()) return
    await delay(50)
  }
  assert.fail(description)
}

test('the bounded proof runner waits for a successful child close', async () => {
  await runBoundedNodeProof(['--eval', 'process.exitCode = 0'], { env: {}, timeoutMs: 5_000 })
})

test('a failed child remains a failed proof', async () => {
  await assert.rejects(runBoundedNodeProof(['--eval', 'process.exitCode = 17'],
    { env: {}, timeoutMs: 5_000 }), /proof child failed/)
})

for (const retainParent of [true, false]) {
  test(retainParent ? 'a deadline forcefully drains a stubborn child and descendant'
    : 'a closing parent cannot cancel forced termination of its stubborn descendant', async () => {
    const scratch = resolve('..', 'tmp')
    await mkdir(scratch, { recursive: true })
    const directory = await mkdtemp(resolve(scratch, 'deepcrm-proof-process-'))
    const pidFile = resolve(directory, 'owned-processes.json'), script = resolve(directory, 'child.mjs')
    let owned: { parent: number; descendant: number } | undefined
    try {
      await writeFile(script, `import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
${retainParent ? "process.on('SIGTERM', () => {});" : ''}
const descendant = spawn(process.execPath, ['--eval',
  "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"], { stdio: 'ignore' });
await writeFile(${JSON.stringify(pidFile)}, JSON.stringify({ parent: process.pid, descendant: descendant.pid }));
setInterval(() => {}, 1000);
`)
      const pending = runBoundedNodeProof([script], { env: {}, timeoutMs: 2_000, killGraceMs: 100 })
      void pending.catch(() => {})
      await waitFor(async () => {
        try { owned = JSON.parse(await readFile(pidFile, 'utf8')); return true } catch { return false }
      }, 'The actual child and descendant must start before this termination proof.')
      assert.ok(owned && alive(owned.parent) && alive(owned.descendant))
      await assert.rejects(pending, /bounded deadline and was terminated/)
      await waitFor(async () => !alive(owned!.parent) && !alive(owned!.descendant),
        'Both actual owned processes must be gone after the deadline.')
    } finally {
      for (const pid of owned ? [owned.parent, owned.descendant] : []) {
        try { process.kill(pid, 'SIGKILL') } catch { /* This exact owned child is already gone. */ }
      }
      await rm(directory, { recursive: true, force: true })
    }
  })
}
