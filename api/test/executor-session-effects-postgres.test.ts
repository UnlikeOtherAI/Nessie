import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { sessionEffectFixture } from './support/executor-session-effect-fixture.js'
import { createJsonExclusive, readJson } from '../../executor/src/coding-session/session-files.js'
import { writeRequest, listRequests } from '../../executor/src/coding-session/session-requests.js'
import { spawnCodingSessionHost } from '../../executor/src/coding-session/host-spawn.js'
import { requestEffectAuthority } from '../../executor/src/coding-session/session-effect-authority.js'
import { writeSecretToFolder } from '../../executor/src/coding-session/secret-destination.js'
import { answerSessionRequest } from '../../executor/src/coding-session/session-answer.js'
import { writeSessionRequests } from '../../executor/src/coding-session/session-request-file.js'

if (!process.env.DATABASE_URL) throw new Error('SESSION_EFFECTS_REQUIRE_DEDICATED_DATABASE')

const expire = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  // Past the route's 30-second reference, not merely its five-second permit.
  // Each effect asks afresh; an expired reference cannot ask at all.
  // See executor/docs/windows-admission-recovery.md.
  t.mock.timers.tick(31_000)
}

for (const seam of ['exclusive-open', 'request-write', 'host-log-open'] as const) {
  test(`actual effect owner refuses expiry after awaited ${seam}`, async t => {
    const f = await sessionEffectFixture()
    try {
      const target = seam === 'exclusive-open' ? join(f.paths.dir, 'claim.json')
        : seam === 'host-log-open' ? f.paths.hostLog : join(f.paths.dir, 'request-intents', `${f.commandId}.json`)
      let reached = false
      if (seam === 'request-write') {
        const original = fs.writeFile
        t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof fs.writeFile>) => {
          const result = await original(...args)
          if (String(args[0]) === target && !reached) { reached = true; expire(t) }
          return result
        })
      } else {
        const original = fs.open
        t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
          const result = await original(...args)
          if (String(args[0]) === target && !reached) { reached = true; expire(t) }
          return result
        })
      }
      syncBuiltinESMExports()
      if (seam === 'exclusive-open') {
        await assert.rejects(createJsonExclusive(target, { claimed: true }, f.effect))
        assert.equal(await fs.readFile(target, 'utf8'), '', 'exclusive uncertain intent is retained')
      } else if (seam === 'request-write') {
        await assert.rejects(writeRequest(f.paths, f.request, f.effect))
        assert.ok(await readJson(target), 'written intent survives refusal before inbox publication')
        assert.deepEqual(await listRequests(f.paths), [])
      } else {
        await assert.rejects(spawnCodingSessionHost({ paths: f.paths, sessionId: f.meta.sessionId,
          configPath: join(f.directory, 'config.json'), entry: join(f.root, 'index.ts') },
        { effect: f.effect, userManager: () => undefined }))
      }
      assert.equal(reached, true)
    } finally {
      t.mock.restoreAll(); t.mock.timers.reset(); syncBuiltinESMExports()
      await f.cleanup()
    }
  })
}

test('queued host consumes the original command and refuses expiry without deleting its intent', async t => {
  const f = await sessionEffectFixture()
  try {
    await writeRequest(f.paths, f.request, f.effect)
    const [request] = await listRequests(f.paths)
    assert.ok(request)
    expire(t)
    assert.throws(() => requestEffectAuthority(f.directory, f.meta, request)?.assertLive())
    assert.equal((await listRequests(f.paths)).length, 1)
    assert.ok(await readJson(join(f.paths.dir, 'request-intents', `${f.commandId}.json`)))
  } finally { t.mock.timers.reset(); await f.cleanup() }
})

test('queued host refuses withdrawn original authority through the actual signed route', async () => {
  const f = await sessionEffectFixture()
  try {
    await writeRequest(f.paths, f.request, f.effect)
    const [request] = await listRequests(f.paths)
    assert.ok(request)
    f.allowed.delete(f.ownerId)
    await assert.rejects(requestEffectAuthority(f.directory, f.meta, request)!.consume())
    assert.equal((await listRequests(f.paths)).length, 1)
  } finally { await f.cleanup() }
})

for (const seam of ['afterRead', 'beforeRename'] as const) {
  test(`actual secret writer reconsumes after ${seam}`, async t => {
    const f = await sessionEffectFixture()
    try {
      await fs.writeFile(join(f.folder, '.env'), 'BEFORE=preserved\n')
      await assert.rejects(writeSecretToFolder({ folder: f.folder, destination: '.env', envName: 'TOKEN',
        value: 'synthetic-only', effect: f.effect, seams: { [seam]: async () => { expire(t) } } }))
      assert.equal(await fs.readFile(join(f.folder, '.env'), 'utf8'), 'BEFORE=preserved\n')
    } finally { t.mock.timers.reset(); await f.cleanup() }
  })
}

test('answer handler retains delivering claim when original authority expires during folder lookup', async t => {
  const f = await sessionEffectFixture()
  try {
    await writeSessionRequests(f.paths, [{ id: 'secret', kind: 'secret', title: 'Synthetic key',
      status: 'pending', answerable: true, openedAt: new Date().toISOString(),
      secretName: 'key', destination: '.env', decisions: ['decline', 'cancel'] }])
    let hostCalls = 0
    const input = { paths: f.paths, effect: f.effect, commandId: f.commandId, hostLive: true,
      answer: { requestId: 'secret', secret: 'synthetic-only' },
      folder: async () => { expire(t); return f.folder }, ensureHost: async () => { hostCalls += 1 } }
    await assert.rejects(answerSessionRequest(input))
    assert.equal(hostCalls, 0)
    assert.equal((await readJson<{ stage: string }>(join(f.paths.answers, 'secret.json')))?.stage, 'delivering')
    assert.equal((await answerSessionRequest(input)).state, 'outcome_unknown')
    assert.deepEqual(await listRequests(f.paths), [])
  } finally { t.mock.timers.reset(); await f.cleanup() }
})

test('actual Codex driver keeps queued command authority across a delayed first launch', async t => {
  const { createCodexDriver } = await import('../../executor/src/coding-session/codex-driver.js')
  const f = await sessionEffectFixture()
  let release!: () => void, reached!: () => void
  const waiting = new Promise<void>(resolve => { reached = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const patches: Record<string, unknown>[] = []
  try {
    // No provider runs: delay the real driver's ownership read, then expire both accepted carriers.
    const context = {
      agent: { command: [process.execPath], args: [], allowedTools: [], disallowedTools: [] },
      paths: f.paths, folder: f.folder, env: {}, roots: [f.folder],
      stillOwner: async () => { reached(); await gate; return true },
      control: { spawnAgent: () => { assert.fail('expired queued command must not spawn') } },
      projector: { text: (value: string) => value },
      state: () => ({ status: 'starting', turn: 0 }),
      update: (patch: Record<string, unknown>) => { patches.push(patch) }, emit: () => undefined,
      log: () => undefined, requests: { withdraw: () => undefined },
    } as unknown as import('../../executor/src/coding-session/agent-process.js').AgentDriverContext
    const driver = createCodexDriver(context)
    const first = driver.send('first', f.commandId, f.effect)
    await Promise.race([
      waiting,
      first.then(() => assert.fail('The first command settled before entering the ownership read')),
    ])
    await driver.send('queued', f.commandId, f.effect)
    expire(t)
    release()
    await assert.rejects(first)
    // Drain uses promises; no wall-clock wait or provider process is needed.
    for (let step = 0; step < 20 && driver.busy(); step += 1) await Promise.resolve()
    assert.equal(driver.busy(), false)
    assert.ok(patches.some(patch => patch.reason === 'session_authority_unavailable'))
  } finally { release?.(); t.mock.timers.reset(); await f.cleanup() }
})
