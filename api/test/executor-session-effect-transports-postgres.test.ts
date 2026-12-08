import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Duplex, PassThrough } from 'node:stream'
import test from 'node:test'
import { sessionEffectFixture } from './support/executor-session-effect-fixture.js'
import { EffectBroker, EffectPipe, EffectReceiver } from '../../executor/src/coding-session/effect-channel.js'
import { attachEffectTransport, effectTransport } from '../../executor/src/coding-session/effect-transport.js'
import { claimHostEffect, recordHostEffectAccepted } from '../../executor/src/coding-session/host-effect-intent.js'

import { createCodexDriver } from '../../executor/src/coding-session/codex-driver.js'
import { createHostProcessControl } from '../../executor/src/coding-session/agent-guard.js'
import { createProjector } from '../../executor/src/coding-session/projection.js'
import { createPathRewriter } from '../../executor/src/coding-session/path-rewrite.js'
import { initialCodingSessionState } from '../../executor/src/coding-session/types.js'
import { SessionRequestBook } from '../../executor/src/coding-session/session-request-book.js'

if (!process.env.DATABASE_URL) throw new Error('EFFECT_TRANSPORT_REQUIRES_DEDICATED_DATABASE')

const pair = () => {
  const a = new PassThrough(), b = new PassThrough()
  return [new EffectPipe(Duplex.from({ readable: a, writable: b })),
    new EffectPipe(Duplex.from({ readable: b, writable: a }))] as const
}

test('private receiver consumes the actual signed route and acknowledges exact frame outcome', async () => {
  const f = await sessionEffectFixture(), [host, child] = pair()
  try {
    const broker = new EffectBroker(host, f.effect.scope), receiver = new EffectReceiver(child)
    const sent = broker.send('launch', 'synthetic-launch', f.effect)
    const operation = await receiver.next()
    assert.equal(operation.frame.data, 'synthetic-launch')
    await operation.consume()
    operation.outcome('accepted')
    await sent
    f.allowed.delete(f.ownerId)
    const input = broker.send('input', 'must-not-be-written', f.effect)
    const rejected = assert.rejects(input)
    const next = await receiver.next()
    await assert.rejects(next.consume())
    next.outcome('refused')
    await rejected
  } finally { host.close(); child.close(); await f.cleanup() }
})

if (process.platform === 'win32') {
  for (const phase of ['before-outcome', 'after-outcome'] as const) {
    test(`native job receiver launch crash ${phase} retains original attempt and cannot relaunch`, async () => {
      const f = await sessionEffectFixture()
      const helper = join(dirname(process.execPath), 'nessie-executor-native.exe')
      // The supported runner supplies this checkout's helper. No override or sibling binary is accepted.
      const script = "require('node:fs').appendFileSync('launches.txt','launched\\n');process.stdin.resume()"
      const args = ['--eval', script]
      const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: join(f.root, 'home'),
        USERPROFILE: join(f.root, 'home') }
      let child: ReturnType<typeof spawn> | undefined
      try {
        const intent = await claimHostEffect(f.paths, f.request, f.effect)
        child = spawn(helper, ['job-run-authorized', '--', process.execPath, ...args], {
          cwd: f.folder, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true,
        })
        attachEffectTransport(child, 3, f.effect.reference, { command: process.execPath, args, cwd: f.folder })
        await effectTransport(child)!.ready
        if (phase === 'after-outcome') await recordHostEffectAccepted(intent, f.request.id)
        // A supported child start may precede scheduling its first instruction. Wait only for our synthetic marker.
        const deadline = Date.now() + 5_000
        while (!await readFile(join(f.folder, 'launches.txt'), 'utf8').catch(() => '') && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        const ended = once(child, 'exit')
        child.kill()
        await ended
        const { SessionEffectAuthority } = await import('../../executor/src/coding-session/session-effect-authority.js')
        const replay = new SessionEffectAuthority(f.directory, f.scope)
        await replay.consume()
        await assert.rejects(claimHostEffect(f.paths, f.request, replay))
        assert.equal(await readFile(join(f.folder, 'launches.txt'), 'utf8'), 'launched\n')
      } finally { child?.kill(); await f.cleanup() }
    })
  }

  test('native input receiver consumes revocation before passing bytes to provider', async () => {
    const f = await sessionEffectFixture()
    const helper = join(dirname(process.execPath), 'nessie-executor-native.exe')
    const args = ['--eval', "process.stdin.on('data',b=>require('node:fs').appendFileSync('input.txt',b))"]
    const child = spawn(helper, ['job-run-authorized', '--', process.execPath, ...args], {
      cwd: f.folder, env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
        HOME: join(f.root, 'home'), USERPROFILE: join(f.root, 'home') },
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    try {
      attachEffectTransport(child, 3, f.effect.reference, { command: process.execPath, args, cwd: f.folder })
      await effectTransport(child)!.ready
      f.allowed.delete(f.ownerId)
      await assert.rejects(effectTransport(child)!.broker.send('input', 'forbidden', f.effect))
      assert.equal(await readFile(join(f.folder, 'input.txt'), 'utf8').catch(() => ''), '')
    } finally { child.kill(); await f.cleanup() }
  })
}

test('provider-active Codex turn refuses the expired queued original command without concatenation', async t => {
  const f = await sessionEffectFixture({ agent: 'codex', root: 'nessie', prompt: '#hold=first first' })
  t.after(f.cleanup)
  const state = initialCodingSessionState(new Date().toISOString())
  const refused = Promise.withResolvers<void>()
  const driver = createCodexDriver({
    agent: { command: [process.execPath, fileURLToPath(new URL('../../executor/test/fixtures/scripted-coding-agent.mjs',
      import.meta.url))], args: [], allowedTools: [], disallowedTools: [] },
    control: createHostProcessControl(fileURLToPath(new URL('./support/coding-agent-guard-entry.ts', import.meta.url))),
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: join(f.root, 'home'),
      USERPROFILE: join(f.root, 'home'), NESSIE_SCRIPTED_RECORD_DIR: f.folder },
    folder: f.folder, roots: [f.folder], paths: f.paths,
    projector: createProjector(createPathRewriter([{ name: 'nessie', paths: [f.folder] }])),
    stillOwner: async () => true, emit: () => undefined, log: () => undefined,
    update: patch => {
      Object.assign(state, patch)
      if (patch.reason === 'session_authority_unavailable') refused.resolve()
    }, state: () => state,
    requests: new SessionRequestBook(() => undefined),
  })
  try {
    let started = false
    await t.test('the signed start is delivered to the provider and recorded as working', async step => {
      try {
        await driver.send('#hold=first first', f.commandId, f.effect)
      } catch (error) {
        const stderr = await readFile(f.paths.agentStderr, 'utf8').catch(() => '')
        const reasons = [
          /EXECUTOR_GUARD_[A-Z_]+|ERR_MODULE_NOT_FOUND|ERR_MODULE_LOAD|SyntaxError/g,
          /Original session effect authority is unavailable/g,
          /the route's reference ran out(?: before it was asked| while it answered)/g,
          /the permit ran out during this computer's own checks/g,
        ].flatMap(pattern => stderr.match(pattern) ?? [])
        step.diagnostic(reasons.join(', ') || 'The guard wrote no recognised startup diagnostic.')
        throw error
      }
      assert.equal(state.status, 'working')
      await f.result(f.commandId, f.meta.sessionId)
      started = true
    })
    if (!started) return
    await t.test('a queued command that expires before the provider is free never reaches it', async () => {
      assert.equal(state.status, 'working')
      const queued = await f.acceptControl('session_send', { sessionId: f.meta.sessionId, message: 'queued-only' })
      await driver.send('queued-only', queued.commandId, queued.effect)
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
      t.mock.timers.tick(6_000)
      await writeFile(join(f.folder, 'release-first'), '')
      await Promise.race([refused.promise, once(AbortSignal.timeout(10_000), 'abort')])
      assert.equal(state.reason, 'session_authority_unavailable')
      const records = (await readFile(join(f.folder, 'agents.jsonl'), 'utf8')).trim().split('\n')
        .map(line => JSON.parse(line) as { event: string; text?: string })
      assert.deepEqual(records.filter(row => row.event === 'message').map(row => row.text), ['#hold=first first'])
    })
  } finally { t.mock.timers.reset(); await driver.endIdle() }
})
