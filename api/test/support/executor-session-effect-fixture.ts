import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExecutorCodingSessionAuthoritySchema } from '@nessie/schemas'
import { executorCustodyHttpFixture } from './executor-custody-http-fixture.js'
import { decryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { recordAuthorizedExecutorCommandReceipt } from '../../../packages/executor-manage/src/executor-daemon-control.js'
import { ensureOwnerOnlyStateDirectory } from '../../../executor/src/state-security.js'
import { replaceOwnerOnlyJson } from '../../../executor/src/owner-only-json.js'
import { SessionEffectAuthority } from '../../../executor/src/coding-session/session-effect-authority.js'
import { codingSessionPaths, ensurePrivateDir } from '../../../executor/src/coding-session/session-files.js'
import { acceptSessionPairingSource } from '../../../executor/src/coding-session/session-authority.js'

/** Actual enrollment, signed command acceptance and loopback owning route. No authority-success port. */
export const sessionEffectFixture = async (startArgs?: Record<string, unknown>) => {
  const f = await executorCustodyHttpFixture()
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.artifacts/t03c/effect-fixtures', randomUUID())
  const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  const cleanup = async () => {
    for (const [key, value] of Object.entries(savedHome)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await f.cleanup()
  }
  try {
    const home = join(root, 'home')
    await mkdir(home, { recursive: true })
    process.env.HOME = home
    process.env.USERPROFILE = home
    const directory = join(root, 'config'), folder = join(root, 'work')
    await mkdir(folder, { recursive: true })
    await ensureOwnerOnlyStateDirectory(directory)
    const apiBaseUrl = await f.app.listen({ host: '127.0.0.1', port: 0 })
    await replaceOwnerOnlyJson(join(directory, 'executor-state.json'), {
      apiBaseUrl, executorId: f.executorId, connectionEpoch: f.currentEpoch(),
      sessionPairingSource: f.acceptedSource(), machinePublicKey: f.machinePublicKey,
      machinePrivateKey: f.machinePrivateKey,
      // The effect consumer needs the accepted pairing, not a locally launched MCP server.
      descriptor: { revision: 1, profiles: [], operationKeys: [],
        limits: { maxCommandRuntimeSeconds: 60, maxResultBytes: 65536, maxSessions: 1 } },
      workspaceFolders: [{ name: 'nessie', path: folder }],
    })
    await acceptSessionPairingSource(directory, f.acceptedSource())
    const binding = await f.bind()
    const commandId = await f.command(binding, f.owner, 'session_start', startArgs)
    assert.equal((await f.poll())?.commandId, commandId)
    const receipt = { commandId, state: 'accepted' as const, occurredAt: new Date().toISOString() }
    const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), receipt }
    await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, { ...payload,
      signature: f.signControl('receipt', payload) }, new Date(), { humanAuthority: f.admission })
    const stored = await f.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    const scope = ExecutorCodingSessionAuthoritySchema.parse(
      decryptExecutorCommandJson(f.encryption, stored.deliveryPayloadCiphertext!).codingSessionAuthority)
    const effect = new SessionEffectAuthority(directory, scope)
    await effect.consume()
    const stateDir = join(directory, 'coding-sessions'), sessionId = randomUUID()
    const paths = codingSessionPaths(stateDir, sessionId)
    await ensurePrivateDir(paths.inbox)
    await ensurePrivateDir(join(stateDir, 'commands'))
    const meta = { version: 1 as const, sessionId, ownerKey: f.ownerKey, agent: 'claude' as const,
      rootName: 'nessie', path: '.', title: 'Synthetic fixture', createdAt: new Date().toISOString(),
      originalManagedStart: { executorId: f.executorId, originalOwnerGeneration: scope.originalOwnerGeneration,
        startCommandId: commandId } }
    const acceptControl = async (tool: string, args: Record<string, unknown>) => {
      const id = await f.command(binding, f.owner, tool, args)
      assert.equal((await f.poll())?.commandId, id)
      const accepted = { commandId: id, state: 'accepted' as const, occurredAt: new Date().toISOString() }
      const input = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), receipt: accepted }
      await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, { ...input,
        signature: f.signControl('receipt', input) }, new Date(), { humanAuthority: f.admission })
      const row = await f.prisma.executorCommand.findUniqueOrThrow({ where: { id } })
      const authority = ExecutorCodingSessionAuthoritySchema.parse(
        decryptExecutorCommandJson(f.encryption, row.deliveryPayloadCiphertext!).codingSessionAuthority)
      const carrier = new SessionEffectAuthority(directory, authority)
      await carrier.consume()
      return { commandId: id, effect: carrier }
    }

    return { ...f, acceptControl, cleanup, root, directory, folder, stateDir, paths, scope, effect, commandId, meta,
      request: { id: commandId, kind: 'start' as const, text: 'Synthetic fixture', at: new Date().toISOString() } }
  } catch (error) {
    await cleanup()
    throw error
  }
}
