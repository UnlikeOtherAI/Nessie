import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { ExecutorCodingSessionAuthoritySchema } from '@nessie/executor-protocol'
import { sessionEffectFixture } from './support/executor-session-effect-fixture.js'
import { createCodingBridge } from '../../executor/src/coding-session/managed-bridge.js'
import { loadCodingSessionsConfig } from '../../executor/src/coding-session/config.js'
import { managedSessionEvidence, prepareManagedBridgeCall } from '../../executor/src/coding-session/session-authority.js'
import { claimManagedStart, recordManagedStartOutcome } from '../../executor/src/coding-session/managed-session-start.js'
import { codingSessionPaths, createJsonExclusive, readJson } from '../../executor/src/coding-session/session-files.js'

if (!process.env.DATABASE_URL) throw new Error('START_REPLAY_REQUIRES_DEDICATED_DATABASE')

for (const phase of ['before-outcome', 'after-outcome', 'conflicting-outcome', 'empty-claim'] as const) {
  for (const change of ['full-quota', 'removed-root'] as const) {
    test(`actual start handler ${phase} replay with ${change} never starts a replacement`, async () => {
      const f = await sessionEffectFixture()
      const savedEntry = process.argv[1]
      const digest = process.env.NESSIE_CODING_SESSIONS_CONFIG_DIGEST
      try {
        const configPath = join(f.directory, 'coding.json')
        await writeFile(configPath, JSON.stringify({ codingSessions: { roots: [{ name: 'nessie', path: f.folder }],
          agents: { claude: { command: [process.execPath] } }, maxLiveSessionsPerOwner: 1,
          agentEnv: { inheritUserSession: false } } }))
        const loaded = await loadCodingSessionsConfig(configPath)
        process.env.NESSIE_CODING_SESSIONS_CONFIG_DIGEST = loaded.digest
        const claim = await claimManagedStart(
          f.stateDir, ExecutorCodingSessionAuthoritySchema.parse(f.effect.scope), f.effect,
        )
        const paths = codingSessionPaths(f.stateDir, claim.sessionId)
        await mkdir(paths.inbox, { recursive: true })
        const meta = { ...f.meta, sessionId: claim.sessionId }
        if (change === 'full-quota') {
          const occupiedId = randomUUID(), occupied = codingSessionPaths(f.stateDir, occupiedId)
          await mkdir(occupied.inbox, { recursive: true })
          await createJsonExclusive(occupied.meta, { ...meta, sessionId: occupiedId })
        }
        if (phase === 'empty-claim') {
          await writeFile(join(f.stateDir, 'accepted-starts', `${f.commandId}.json`), '')
        } else await createJsonExclusive(paths.meta, meta)
        const result = { sessionId: meta.sessionId, status: 'starting', agent: 'claude',
          startPhase: 'request_and_host_created',
          startEvidence: managedSessionEvidence(meta.originalManagedStart, meta.sessionId, meta.ownerKey) }
        // Explicit crash-phase fixture: this is not evidence of a live installed launch.
        if (phase === 'after-outcome' || phase === 'conflicting-outcome') {
          await recordManagedStartOutcome(
            f.stateDir, ExecutorCodingSessionAuthoritySchema.parse(f.effect.scope), result,
          )
        }
        if (phase === 'conflicting-outcome') {
          const path = join(f.stateDir, 'accepted-starts', `${f.commandId}.outcome.json`)
          const outcome = await readJson<Record<string, unknown>>(path)
          await writeFile(path, JSON.stringify({ ...outcome, result: { ...result, sessionId: f.commandId } }))
        }
        if (change === 'removed-root') await rename(f.folder, `${f.folder}-removed`)
        process.argv[1] = resolve('src/index.ts') // test runner's cwd is executor/
        const bridge = await createCodingBridge(loaded)
        // The bridge consumes fresh authority for the replay of this original selection.
        const callMeta = { ownerKey: f.ownerKey, commandId: f.commandId, daemonControl: true,
          connectionEpoch: f.currentEpoch(), sessionPairingSource: f.acceptedSource(),
          codingSessionAuthority: f.scope, codingSessionReference: f.effect.reference.reference }
        const args = { agent: 'claude', root: 'nessie', prompt: 'Synthetic fixture' }
        await prepareManagedBridgeCall(f.directory, f.stateDir, 'session_start', args, callMeta)
        if (phase === 'after-outcome') assert.deepEqual(await bridge.call('session_start', args, callMeta), result)
        else await assert.rejects(bridge.call('session_start', args, callMeta),
          (error: unknown) => error instanceof Error && error.message.includes('Reconcile'))
        assert.equal(await readJson(paths.spawnMarker), undefined)
        assert.equal(await readJson(join(paths.inbox, `${f.commandId}.json`)), undefined)
      } finally {
        process.argv[1] = savedEntry
        if (digest === undefined) delete process.env.NESSIE_CODING_SESSIONS_CONFIG_DIGEST
        else process.env.NESSIE_CODING_SESSIONS_CONFIG_DIGEST = digest
        await f.cleanup()
      }
    })
  }
}
