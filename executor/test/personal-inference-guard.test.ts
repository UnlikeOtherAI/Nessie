import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import type { PersonalInferenceAuthority, PersonalInferencePrincipal } from '@nessie/schemas'

import { PersonalInferenceGuard } from '../src/personal-inference-guard.js'
import { assertPersonalInferenceFilePath, assertPersonalInferenceWorkspace } from '../src/personal-inference-paths.js'
import { createExecutorMcpSessionManager } from '../src/mcp-session-manager.js'
import { executeExecutorMcpCommand } from '../src/mcp-dispatch.js'
import { verifyInferenceTestState } from './fixtures/local-inference-security.js'

const principal: PersonalInferencePrincipal = {
  serverOrigin: 'https://selfhost.example', identityIssuer: 'https://identity.example',
  organizationId: 'org', teamId: 'team', ownerUserId: 'b518bb56-8077-4ad3-9dca-a80cfec12b84', ownerSubject: 'subject',
}
const authority: PersonalInferenceAuthority = {
  principal, agent: { kind: 'private', id: 'b518bb56-8077-4ad3-9dca-a80cfec12b83', ownerUserId: 'b518bb56-8077-4ad3-9dca-a80cfec12b84', teamId: 'team' },
  origin: { kind: 'interactive', requestingUserId: 'b518bb56-8077-4ad3-9dca-a80cfec12b84', rootRunId: 'root' },
  runId: 'b518bb56-8077-4ad3-9dca-a80cfec12b82', rootRunId: 'root', soleReaderUserId: 'b518bb56-8077-4ad3-9dca-a80cfec12b84',
}
const protection = { profileId: 'profile-a', principal, backgroundConsentRevision: null }
const security = { platform: 'win32' as const, helper: verifyInferenceTestState }

const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-personal-guard-'))
  const guard = PersonalInferenceGuard.open({ directory, security,
    processIdentity: async () => ({ pid: process.pid, startedAt: '1' }),
    verifyRuntimeInventory: async () => true,
  })
  return { directory, guard, clean: () => rm(directory, { recursive: true, force: true }) }
}

test('unknown compatibility prevents any credential write; inactive access preserves behavior', async () => {
  const { directory, guard, clean } = await fixture()
  try {
    await guard.assertExecutionAuthority(null)
    const host = await guard.admitHostExecution('normal preexisting terminal', null)
    let saved = false
    await assert.rejects(guard.activate(protection, async () => { saved = true }), /incompatible_sessions/u)
    assert.equal(saved, false)
    await host.release()
    const unverified = PersonalInferenceGuard.open({ directory, security })
    await assert.rejects(unverified.activate(protection, async () => { saved = true }), /runtime_unverified/u)
    assert.equal(saved, false)
  } finally { await clean() }
})

test('one shared guard rejects other owners/servers and shared agents across pairings', async () => {
  const { directory, guard, clean } = await fixture()
  try {
    await guard.activate(protection, async () => undefined)
    const sibling = PersonalInferenceGuard.open({ directory, security,
      processIdentity: async () => ({ pid: process.pid, startedAt: '1' }),
    })
    for (const value of [null, { ...authority, agent: { ...authority.agent, kind: 'team' } },
      { ...authority, principal: { ...principal, ownerUserId: 'other' } },
      { ...authority, principal: { ...principal, serverOrigin: 'https://other.example' } }]) {
      await assert.rejects(sibling.admitHostExecution('other pairing', value), /host_authority_required/u)
    }
    const own = await sibling.admitHostExecution('private terminal', authority)
    await own.release()
  } finally { await clean() }
})

test('one custodian may explicitly connect independent teams; removing one profile retains the other fence', async () => {
  const { guard, clean } = await fixture()
  const secondPrincipal = { ...principal, organizationId: 'org-b', teamId: 'team-b' }
  const secondAuthority = { ...authority, principal: secondPrincipal, agent: { ...authority.agent, teamId: 'team-b' } }
  try {
    await guard.activate(protection, async () => undefined)
    await assert.rejects(guard.assertExecutionAuthority(secondAuthority), /host_authority_required/u)
    await guard.activate({ profileId: 'profile-b', principal: secondPrincipal, backgroundConsentRevision: null },
      async () => undefined)
    await guard.assertExecutionAuthority(secondAuthority)
    await guard.assertExecutionAuthority(authority)
    await guard.deactivate('profile-a', async () => undefined)
    await assert.rejects(guard.assertExecutionAuthority(authority), /host_authority_required/u)
    await assert.rejects(guard.assertExecutionAuthority(null), /host_authority_required/u)
    await guard.assertExecutionAuthority(secondAuthority)
    await guard.deactivate('profile-b', async () => undefined)
    await guard.assertExecutionAuthority(null)
  } finally { await clean() }
})

test('a failed token write retains the host fence; failed token deletion cannot lift it', async () => {
  const { guard, clean } = await fixture()
  try {
    await assert.rejects(guard.activate(protection, async () => {
      throw new Error('write interrupted')
    }), /interrupted/u)
    await assert.rejects(guard.assertExecutionAuthority(null), /host_authority_required/u)
    await assert.rejects(guard.deactivate('profile-a', async () => { throw new Error('clear failed') }), /clear failed/u)
    await assert.rejects(guard.assertExecutionAuthority(null), /host_authority_required/u)
    await guard.deactivate('profile-a', async () => undefined)
    await guard.assertExecutionAuthority(null)
  } finally { await clean() }
})

test('a missing fence beside persisted profiles fails closed', async () => {
  const { directory, guard, clean } = await fixture()
  try {
    await mkdir(join(directory, 'profiles'), { mode: 0o700 })
    await assert.rejects(guard.assertExecutionAuthority(null), /guard_missing/u)
  } finally { await clean() }
})

test('credential activation and another process host admission cannot cross the same barrier', async () => {
  const { directory, guard, clean } = await fixture()
  const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(
    new URL('./fixtures/personal-inference-guard-child.mjs', import.meta.url)), directory], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const done = new Promise<number | null>((resolve) => { child.once('exit', resolve) })
  try {
    assert.equal((await lines.next()).value, 'activation-held')
    await assert.rejects(guard.admitHostExecution('concurrent other-user terminal', null), /admission_busy/u)
    child.stdin.end('release\n')
    assert.equal(await done, 0)
    await assert.rejects(guard.admitHostExecution('late other-user terminal', null), /host_authority_required/u)
  } finally {
    child.kill()
    await done
    await clean()
  }
})

test('workspace grants and aliases cannot cover the canonical protected subtree', async () => {
  const { directory, clean } = await fixture()
  try {
    const protectedRoot = join(directory, 'protected')
    const allowed = join(directory, 'project')
    await mkdir(protectedRoot)
    await mkdir(allowed)
    await writeFile(join(protectedRoot, 'sentinel.json'), '{}')
    await assert.rejects(assertPersonalInferenceWorkspace(directory, protectedRoot), /protected_workspace/u)
    await assert.rejects(assertPersonalInferenceWorkspace(protectedRoot, protectedRoot), /protected_workspace/u)
    await assert.rejects(assertPersonalInferenceFilePath(
      join(protectedRoot, 'new.json'), protectedRoot,
    ), /protected_path/u)
    await assertPersonalInferenceWorkspace(allowed, protectedRoot)
    const alias = join(directory, 'alias')
    await symlink(protectedRoot, alias, process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(assertPersonalInferenceWorkspace(alias, protectedRoot), /protected_workspace/u)
    await assert.rejects(assertPersonalInferenceFilePath(
      join(alias, 'sentinel.json'), protectedRoot,
    ), /protected_path/u)
  } finally { await clean() }
})

test('custom stdio discovery cannot execute host code while protected without owner-run authority', async () => {
  const { directory, guard, clean } = await fixture()
  try {
    await guard.activate(protection, async () => undefined)
    const script = join(directory, 'must-not-start.cjs')
    const marker = join(directory, 'started')
    await writeFile(script, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')`)
    const sessions = createExecutorMcpSessionManager([{ name: 'custom', command: [process.execPath, script] }],
      { maxResultBytes: 4096 }, { personalGuard: guard })
    await assert.rejects(sessions.listTools('custom'), /host_authority_required/u)
    await assert.rejects(sessions.callTool('custom', 'any', {}), /host_authority_required/u)
    await assert.rejects(readFile(marker), { code: 'ENOENT' })
    await sessions.stopAll()
  } finally { await clean() }
})

test('protected custom MCP remains reachable for an explicit owner-private call', async () => {
  const { guard, clean } = await fixture()
  const script = fileURLToPath(new URL('./fixtures/scripted-mcp-server.mjs', import.meta.url))
  const sessions = createExecutorMcpSessionManager([{ name: 'scripted', command: [process.execPath, script],
    env: { NESSIE_TEST_MCP_MODE: 'ok' },
  }], { maxResultBytes: 4096 }, { personalGuard: guard, log: () => undefined })
  try {
    await guard.activate(protection, async () => undefined)
    await assert.rejects(sessions.callTool('scripted', 'echo', { personalAuthority: authority }), /host_authority_required/u)
    const runId = 'b518bb56-8077-4ad3-9dca-a80cfec12b82'
    const agentId = 'b518bb56-8077-4ad3-9dca-a80cfec12b83'
    const actorUserId = 'b518bb56-8077-4ad3-9dca-a80cfec12b84'
    const discoveryAuthority = { ...authority, runId,
      principal: { ...principal, ownerUserId: actorUserId },
      agent: { ...authority.agent, id: agentId, ownerUserId: actorUserId },
      origin: { ...authority.origin, requestingUserId: actorUserId }, soleReaderUserId: actorUserId,
    }
    // Binding is tested before touching the manager: a mismatched signed run cannot spawn discovery.
    const mismatch = await executeExecutorMcpCommand('mcp.tools', { server: 'scripted' }, sessions, {
      commandId: runId, payload: { args: { server: 'scripted' }, owner: { agentId, actorUserId }, runId,
        personalAuthority: { ...discoveryAuthority, runId: 'different-run' } },
    })
    assert.equal(mismatch.code, 'EXECUTOR_PERSONAL_AUTHORITY_INVALID')
    const tools = await executeExecutorMcpCommand('mcp.tools', { server: 'scripted' }, sessions, {
      commandId: runId, payload: { args: { server: 'scripted' }, owner: { agentId, actorUserId }, runId,
        personalAuthority: discoveryAuthority },
    })
    assert.equal(tools.success, true)
    await assert.rejects(sessions.probe('scripted'), /host_authority_required/u)
    const result = await sessions.callTool('scripted', 'echo', { value: 'private' }, {
      'nessie/personal-authority': authority,
    })
    assert.equal(result.success, true)
    // A cached process must not let a subsequent shared/unknown caller through.
    await assert.rejects(sessions.callTool('scripted', 'echo', {}), /host_authority_required/u)
    await assert.rejects(sessions.stopAll(), /could not be proved/u)
    // SDK stdio spawning has no native Job/cgroup birth containment. Closing
    // its observed tree must not erase the evidence of an unobserved escape.
    const registrations = (await guard.status()).registrations
    assert.equal(registrations.length, 1)
    assert.ok(registrations[0]!.execution!.identity.startedAt)
  } finally { await sessions.stopAll(); await clean() }
})

test('a missing MCP command releases only a proven no-spawn admission; a Windows shell wrapper retains it', async () => {
  const { guard, clean } = await fixture()
  const sessions = createExecutorMcpSessionManager([{ name: 'absent', command: ['nessie-test-missing-binary-68c7'] }],
    { maxResultBytes: 4096 }, { personalGuard: guard, log: () => undefined })
  try {
    await guard.activate(protection, async () => undefined)
    const result = await sessions.listTools('absent', undefined, undefined, authority)
    assert.equal(result.success, false)
    // cross-spawn (inside the SDK) starts cmd.exe on Windows for an unresolved
    // command. A missing program therefore is not evidence that nothing ran.
    assert.equal((await guard.status()).registrations.length, process.platform === 'win32' ? 1 : 0)
  } finally { await sessions.stopAll(); await clean() }
})
