import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { z } from 'zod'
import { PersonalChatgptConnectIntentSchema, PersonalChatgptConsoleStatusSchema,
  type PersonalChatgptConnectIntent } from '@nessie/schemas'
import type { InstalledChatgptServer } from './chatgpt-installed-server.js'
import { waitForInstalledFixture } from './chatgpt-installed-server.js'

const user = 'nessie-chatgpt-fixture-68c7'
const state = `/home/${user}/.local/state/nessie-executor/paired`
const workspace = `/home/${user}/work`
const pairing = z.object({ status: z.literal('waiting'), code: z.string().regex(/^[0-9]{8}$/),
  fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/) })

/** Foreground operations publish initial status and final status after tree close. */
export const installedConsoleStatus = (output: string) => {
  const statuses = output.trim().split(/\r?\n/).map(line =>
    PersonalChatgptConsoleStatusSchema.parse(JSON.parse(line)))
  return statuses[statuses.length - 1]!
}

type InstalledChild = { processHandle: ChildProcessWithoutNullStreams; completion: Promise<void>;
  isClosed: () => boolean; status: () => { output: string; code: number | null } }

/** Fixed installed CLI only; its key generation and all custody stay in the native fixture account. */
export const createInstalledNativeController = (server: InstalledChatgptServer) => {
  let intent: PersonalChatgptConnectIntent | null = null
  let selectedProfileId: string | undefined
  let actor: InstalledChild | null = null, daemon: InstalledChild | null = null
  const children = new Set<InstalledChild>()
  const child = (args: string[], operation?: unknown): InstalledChild => {
    if (process.platform !== 'linux') throw new Error('Installed native controller requires Linux')
    const processHandle: ChildProcessWithoutNullStreams = spawn('sudo', ['-n', '-H', '-u', user, 'env',
      'NESSIE_EXECUTOR_ALLOW_LOCAL_API=1', 'NESSIE_API_PORT=5864', '/usr/bin/nessie-executor', ...args],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let output = '', bytes = 0, closed = false, code: number | null = null, failed = false
    processHandle.stdout.on('data', (data: Buffer) => {
      bytes += data.byteLength
      if (bytes > 64 * 1024) { failed = true; return }
      output += data.toString('utf8')
    })
    // Drain private diagnostics without forwarding anything from the fixture UID.
    processHandle.stderr.on('data', (data: Buffer) => { if (data.byteLength > 64 * 1024) failed = true })
    processHandle.on('error', () => { failed = true })
    const completion = new Promise<void>(resolve => processHandle.once('close', value => {
      code = value; closed = true; resolve()
    }))
    processHandle.stdin.end(operation === undefined ? undefined : JSON.stringify(operation))
    const handle = { processHandle, completion, isClosed: () => closed,
      status: () => { if (failed) throw new Error('Installed CLI pipe failed'); return { output, code } } }
    children.add(handle)
    return handle
  }
  const one = async (args: string[], operation?: unknown) => {
    const handle = child(args, operation)
    await waitForInstalledFixture(async () => handle.isClosed() ? true : null)
    await handle.completion
    const result = handle.status()
    if (result.code !== 0) throw new Error('Installed CLI refused operation')
    return result.output
  }
  const control = async (operation: 'status' | 'disconnect'):
  Promise<z.infer<typeof PersonalChatgptConsoleStatusSchema>> => {
    if (!intent) throw new Error('Installed computer has not paired')
    const statusText = await one(['personal-chatgpt', '--operation-stdin', '--state-dir', state], {
      operation: 'status', intent: { ...intent, ...(selectedProfileId ? { profileId: selectedProfileId } : {}) },
    })
    const status = installedConsoleStatus(statusText)
    if (operation === 'status') return status
    if (status.profiles.length !== 1) throw new Error('Installed profile scope is ambiguous')
    const profile = status.profiles[0]!
    const disconnected = installedConsoleStatus(await one(
      ['personal-chatgpt', '--operation-stdin', '--state-dir', state], {
        operation: 'disconnect', intent: { ...intent, profileId: profile.profileId },
      }))
    if (disconnected.profiles.every(item => item.phase === 'disconnected')) return disconnected
    return waitForInstalledFixture(async () => {
      const current = await control('status')
      return current.profiles.every(item => item.phase === 'disconnected') ? current : null
    })
  }
  const stopDaemon = async () => {
    if (actor && !actor.isClosed()) throw new Error('The credential actor must finish before daemon shutdown')
    if (daemon && !daemon.isClosed()) {
      const handle = daemon
      handle.processHandle.kill('SIGTERM')
      await waitForInstalledFixture(async () => handle.isClosed() ? true : null)
      await handle.completion
    }
    return { daemonClosed: true }
  }
  return {
    stopDaemon,
    resume: async (profileId?: string) => {
      if (!server.resumed || intent) throw new Error('The original installed fixture must be explicitly resumed')
      const local = z.object({ executorId: z.string().uuid(), apiBaseUrl: z.literal('http://127.0.0.1:5864') })
        .parse(JSON.parse(await one(['describe', '--state-dir', state])))
      const executor = await server.prisma.executor.findFirst({ where: { id: local.executorId,
        organizationId: server.publicScope.organizationId, pairingTeamId: server.publicScope.teamId,
        pairingOwnerUserId: server.publicScope.ownerUserId, scopeKind: 'private', removedAt: null } })
      if (!executor) throw new Error('Installed pairing is outside the resumed fixture')
      intent = PersonalChatgptConnectIntentSchema.parse({ version: 1, kind: 'personal-chatgpt-connect',
        apiOrigin: server.publicScope.apiOrigin, executorId: executor.id,
        organizationId: server.publicScope.organizationId, teamId: server.publicScope.teamId })
      selectedProfileId = profileId
      // Keep an ordinary managed daemon live during historical clearance;
      // success must not depend on silencing the rest of this computer.
      daemon = child(['serve', '--state-dir', state])
      await waitForInstalledFixture(async () => {
        try { await one(['heartbeat', '--state-dir', state]); return true } catch { return null }
      })
      const status = await control('status')
      if (status.profiles.length !== 1) throw new Error('Resumed profile scope is ambiguous')
      selectedProfileId = status.profiles[0]!.profileId
      return { executorId: executor.id, profileId: selectedProfileId, resumed: true }
    },
    pair: async () => {
      if (intent) throw new Error('Installed computer is already paired in this fixture')
      const waiting = pairing.parse(JSON.parse(await one(['pairing-start', '--api', server.publicScope.apiOrigin,
        '--state-dir', state, '--workspace', workspace, '--json'])))
      const claim = z.object({ executorId: z.string().uuid() }).parse(await server.ownerRequest({ method: 'POST',
        url: '/api/executor-pairing/claim', payload: { code: waiting.code, fingerprint: waiting.fingerprint,
          label: 'Installed Linux private journey', scope: { kind: 'private',
            organizationId: server.publicScope.organizationId }, teamId: server.publicScope.teamId } }))
      const paired = z.object({ status: z.literal('paired'), executorId: z.string().uuid() }).parse(
        JSON.parse(await one(['pairing-status', '--state-dir', state, '--json'])))
      if (paired.executorId !== claim.executorId) throw new Error('Installed pairing changed scope')
      intent = PersonalChatgptConnectIntentSchema.parse({ version: 1, kind: 'personal-chatgpt-connect',
        apiOrigin: server.publicScope.apiOrigin, executorId: claim.executorId,
        organizationId: server.publicScope.organizationId, teamId: server.publicScope.teamId })
      // serve owns both the executor claim and local host session. connect
      // retains a live socket, so it is not a one-shot preparation command.
      daemon = child(['serve', '--state-dir', state])
      await waitForInstalledFixture(async () => {
        try { await one(['heartbeat', '--state-dir', state]); return true } catch { return null }
      })
      return { executorId: claim.executorId, intent }
    },
    start: async () => {
      if (!intent || actor && !actor.isClosed()) throw new Error('Installed actor is already active or unpaired')
      actor = child(['personal-chatgpt', '--operation-stdin', '--state-dir', state], {
        operation: 'start', acknowledgeHostRestriction: true, intent,
      })
      const handle = actor
      const started = await waitForInstalledFixture(async () => {
        const output = handle.status().output
        const completeLines = output.split('\n')
        completeLines.pop()
        const first = completeLines.find(line => line.trim().startsWith('{'))
        if (first) return PersonalChatgptConsoleStatusSchema.parse(JSON.parse(first))
        if (handle.isClosed()) throw new Error('Installed actor exited before public status')
        return null
      })
      if (started.profiles.length !== 1) throw new Error('Installed actor scope is ambiguous')
      selectedProfileId = started.profiles[0]!.profileId
      return started
    },
    status: () => control('status'),
    background: async (enabled: boolean, expectedRevision: number | null) => {
      if (!intent || !selectedProfileId) throw new Error('Choose the installed profile first')
      return installedConsoleStatus(await one(['personal-chatgpt', '--operation-stdin', '--state-dir', state], {
        operation: 'background-consent', intent: { ...intent, profileId: selectedProfileId }, enabled, expectedRevision,
      }))
    },
    wire: async () => {
      if (!selectedProfileId) throw new Error('Choose the installed profile first')
      return z.object({ version: z.literal(1), counts: z.record(z.number().int().nonnegative()) }).strict()
        .parse(JSON.parse(await one(['installed-fixture-wire-status', '--profile-id', selectedProfileId])))
    },
    disconnect: () => control('disconnect'),
    exited: async () => {
      if (!actor) throw new Error('Installed actor has not started')
      const handle = actor
      await waitForInstalledFixture(async () => handle.isClosed() ? true : null)
      await handle.completion
      return { actorClosed: true }
    },
    unpair: async () => {
      if (actor && !actor.isClosed()) throw new Error('Installed actor must finish disconnect before unpair')
      const status = await control('status')
      if (status.profiles.some(profile => profile.phase !== 'disconnected')) {
        throw new Error('Installed credential profiles have not completed disconnect')
      }
      await stopDaemon()
      await one(['unpair', '--state-dir', state, '--json'])
      return { unpaired: true }
    },
    assertDrained: () => {
      if ([...children].some(handle => !handle.isClosed())) throw new Error('Installed child tree remains active')
    },
  }
}
