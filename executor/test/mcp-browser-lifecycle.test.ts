import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExecutorMcpSessionManager } from '../src/mcp-session-manager.js'
import type { ExecutorLocalMcpServer } from '../src/mcp-servers.js'

const fixture = fileURLToPath(new URL('./fixtures/scripted-mcp-server.mjs', import.meta.url))
const server = (name: string, log: string, browser: boolean, delay = 0): ExecutorLocalMcpServer => ({
  name, command: [process.execPath, fixture],
  env: { NESSIE_TEST_MCP_START_LOG: log, NESSIE_TEST_MCP_INIT_DELAY_MS: String(delay) },
  ...(browser ? { browser: { handle: name, label: name, mode: 'managed', engine: 'chrome', localExtraction: false } } : {}),
})
const pids = async (path: string) => (await readFile(path, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(Number)
const running = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (predicate: () => Promise<boolean>) => {
  const deadline = Date.now() + 10_000
  while (!await predicate()) {
    assert.ok(Date.now() < deadline, 'child process lifecycle settled within deadline')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

test('disconnect retires a browser still starting while an ordinary MCP session survives', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-browser-disconnect-'))
  const browserLog = join(directory, 'browser.log')
  const ordinaryLog = join(directory, 'ordinary.log')
  const sessions = createExecutorMcpSessionManager([
    server('chrome', browserLog, true, 500), server('ordinary', ordinaryLog, false),
  ], { maxResultBytes: 65_536 })
  try {
    assert.equal((await sessions.callTool('ordinary', 'echo')).success, true)
    const started = sessions.callTool('chrome', 'echo')
    await until(async () => (await pids(browserLog)).length === 1)
    const stopped = sessions.stopAll({ browsersOnly: true })
    assert.equal((await sessions.callTool('ordinary', 'echo')).success, true)
    await stopped
    await started
    await until(async () => (await pids(browserLog)).every((pid) => !running(pid)))
    assert.equal((await sessions.callTool('ordinary', 'echo')).success, true)
    assert.equal((await pids(ordinaryLog)).length, 1, 'ordinary program keeps its initialized session')
    assert.equal(running((await pids(ordinaryLog))[0]!), true)
  } finally {
    await sessions.stopAll()
    await until(async () => (await pids(ordinaryLog)).every((pid) => !running(pid)))
    await rm(directory, { recursive: true, force: true })
  }
})

test('Stop followed by a deliberate request starts a fresh process for the same browser handle only', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-browser-stop-'))
  const browserLog = join(directory, 'browser.log')
  const ordinaryLog = join(directory, 'ordinary.log')
  const sessions = createExecutorMcpSessionManager([
    server('chrome', browserLog, true), server('ordinary', ordinaryLog, false),
  ], { maxResultBytes: 65_536 })
  try {
    assert.equal((await sessions.callTool('chrome', 'echo')).success, true)
    assert.equal((await sessions.callTool('ordinary', 'echo')).success, true)
    assert.equal((await sessions.callTool('chrome', 'browser_close')).success, true)
    await until(async () => !running((await pids(browserLog))[0]!))
    assert.equal((await sessions.callTool('chrome', 'echo')).success, true)
    assert.equal((await pids(browserLog)).length, 2)
    assert.equal((await sessions.callTool('ordinary', 'browser_close')).success, true)
    assert.equal((await sessions.callTool('ordinary', 'echo')).success, true)
    assert.equal((await pids(ordinaryLog)).length, 1)
  } finally {
    await sessions.stopAll()
    await until(async () => (await pids(browserLog)).every((pid) => !running(pid)))
    await rm(directory, { recursive: true, force: true })
  }
})
