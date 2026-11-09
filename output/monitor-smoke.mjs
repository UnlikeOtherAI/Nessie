import assert from 'node:assert/strict'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { startComputerMonitor } from '../executor/dist/computer-monitor.js'
const state = await mkdtemp(join(tmpdir(), 'nessie-github-ci-smoke-'))
const monitor = startComputerMonitor(state, { enabled: async () => true,
  probe: async () => ({ accounts: [], incomplete: false }) })
try {
  monitor.connected(true)
  monitor.request({ expiresAt: new Date(Date.now() + 15_000).toISOString() })
  for (let attempt = 0; attempt < 100 && !monitor.current(); attempt++) await setTimeout(100)
  const snapshot = monitor.current()
  assert(snapshot, 'the real monitor must return a system sample under viewer demand')
  assert.equal(Object.hasOwn(snapshot, 'ci'), false)
  console.log(JSON.stringify({ os: snapshot.os, memoryTotalBytes: snapshot.memoryTotalBytes,
    ciPresent: Object.hasOwn(snapshot, 'ci') }))
} finally { monitor.stop(); await rmdir(state) }
