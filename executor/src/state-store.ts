import { randomBytes } from 'node:crypto'
import { browserFacts } from './playwright-browser-configuration.js'
import { readFile, readdir, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { canonicalExecutorJson, ExecutorMcpServerNamesSchema } from '@nessie/schemas'
import { codingSessionsStateIsConsistent } from './coding-sessions-policy.js'
import { parseLocalCommandPolicy } from './command-policy.js'
import { executorLocalMcpServerNames } from './mcp-servers.js'
import { assertOwnerOnlyStatePath, ensureOwnerOnlyStateDirectory } from './state-security.js'
import { replaceOwnerOnlyJson } from './owner-only-json.js'
import {
  type ExecutorLocalState,
  type ExecutorDeepTestExecutionGrant,
  type ExecutorGuestVmExecutionConfig,
  type ExecutorStateSaveDependencies,
  type ExecutorPreparedPairing,
} from './executor-state-types.js'
import {
  validLocalInferenceState,
  type LegacySingleRootShape,
  migratedWorkspaceFolders,
  validBrowserSandbox,
  validCodexSandbox,
  parseLocalMcpServers,
  validPreparedPairing,
} from './executor-state-validation.js'
import {
  deepTestSourceGrantPath,
  deepTestExecutionGrantPath,
  sourceGrantFor,
  executionGrantFor,
  sameSourceGrant,
  sameExecutionGrant,
  loadExecutorDeepTestSourceGrant,
  loadExecutorDeepTestExecutionGrant,
} from './deeptest-grants.js'
import {
  assertOwnerOnly,
  assertSecureDirectory,
  missing,
  removeOwnerOnlyFile,
  withStateMutationLock,
} from './state-file-security.js'
const STATE_FILE = 'executor-state.json'
const PAIRING_FILE = 'executor-pairing.json'
const RUNTIME_DIRECTORY = 'runtime'

export const newLocalInferenceReceiptJournalKey = (): string => randomBytes(32).toString('base64url')

export const executorGuestVmExecutionConfig = (
  grant: ExecutorDeepTestExecutionGrant,
): ExecutorGuestVmExecutionConfig => ({
  browserSandbox: {
    allowedOrigins: [...grant.browser.allowedOrigins],
    guestInitrdBuilderPath: grant.runtime.guestInitrdBuilderPath,
    guestRuntimeBundlePath: grant.runtime.guestRuntimeBundlePath,
    kernelPath: grant.runtime.kernelPath,
    vmHelperPath: grant.runtime.vmHelperPath,
  },
  descriptor: grant.descriptor,
  workspaceFolders: grant.workspaceFolders.map((folder) => ({ ...folder })),
})

const statePath = (stateDir: string): string => resolve(stateDir, STATE_FILE)
const pairingPath = (stateDir: string): string => resolve(stateDir, PAIRING_FILE)

export const loadExecutorState = async (stateDir: string): Promise<ExecutorLocalState> => {
  const path = statePath(stateDir)
  await assertOwnerOnly(dirname(path), 'directory')
  await assertOwnerOnly(path, 'file')
  const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<ExecutorLocalState>
  if (parsed.commandPolicy !== undefined) parsed.commandPolicy = parseLocalCommandPolicy(parsed.commandPolicy)
  const workspaceFolders = migratedWorkspaceFolders(parsed as LegacySingleRootShape)
  const mcpServers = parsed.mcpServers === undefined ? undefined : parseLocalMcpServers(parsed.mcpServers)
  if (
    typeof parsed.apiBaseUrl !== 'string'
    || typeof parsed.executorId !== 'string'
    || typeof parsed.machinePrivateKey !== 'string'
    || typeof parsed.machinePublicKey !== 'string'
    || (parsed.localInference !== undefined && !validLocalInferenceState(parsed.localInference))
    || workspaceFolders === null
    || mcpServers === null
    || (parsed.nativeHelperPath !== undefined && typeof parsed.nativeHelperPath !== 'string')
    || (parsed.browserSandbox !== undefined && !validBrowserSandbox(parsed.browserSandbox))
    || (parsed.codexSandbox !== undefined && !validCodexSandbox(parsed.codexSandbox))
    || !parsed.descriptor
  ) {
    throw new Error('Executor state is malformed.')
  }
  const descriptor = parsed.descriptor as ExecutorLocalState['descriptor']
  // The descriptor's names and the local launch specs are written together and
  // read together: one without the other, or a pair that disagrees, is a
  // hand-edited file, and the fail-closed answer is to refuse the pairing
  // rather than guess which half the person meant.
  const descriptorMcpServers = descriptor.mcpServers
  if (
    (descriptorMcpServers === undefined) !== (mcpServers === undefined)
    || (descriptorMcpServers !== undefined && (
      !ExecutorMcpServerNamesSchema.safeParse(descriptorMcpServers).success
      || canonicalExecutorJson(descriptorMcpServers)
        !== canonicalExecutorJson(executorLocalMcpServerNames(mcpServers ?? []))
    ))
  ) {
    throw new Error('Executor state is malformed.')
  }
  if (!codingSessionsStateIsConsistent(descriptor.codingSessions, mcpServers)) throw new Error('Executor state is malformed.')
  const browserTargets = (mcpServers ?? []).flatMap(server => browserFacts(server) ?? [])
  if (canonicalExecutorJson(descriptor.browserTargets ?? []) !== canonicalExecutorJson(browserTargets)) {
    throw new Error('Browser configuration does not match its signed capability facts.')
  }
  // The single legacy root becomes one named folder here and nowhere else, and
  // `workspaceRoot` is dropped so no later save can write both spellings.
  const rest = { ...(parsed as ExecutorLocalState) } as ExecutorLocalState & { workspaceRoot?: string }
  delete rest.workspaceRoot
  if (mcpServers === undefined) delete rest.mcpServers
  return { ...rest, ...(mcpServers === undefined ? {} : { mcpServers }), workspaceFolders }
}

const STATE_DIRECTORY_NAME = /^[A-Za-z0-9-]{1,128}$/

/**
 * A native host is registered once per Chrome profile, while a desktop can
 * hold several pairings. Scan only a proved owner-only root and admit a child
 * only when its protected state both loads and names that child. Broken or old
 * entries cannot block another pairing's consent flow.
 */
export const loadExecutorStatesFromRoot = async (stateRoot: string): Promise<ExecutorLocalState[]> => {
  await assertOwnerOnlyStatePath(stateRoot, 'directory')
  const entries = await readdir(stateRoot, { withFileTypes: true })
  const states: ExecutorLocalState[] = []
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !STATE_DIRECTORY_NAME.test(entry.name)) continue
    const state = await loadExecutorState(resolve(stateRoot, entry.name)).catch(() => null)
    if (state?.executorId === entry.name) states.push(state)
  }
  return states
}

export const saveExecutorState = async (
  stateDir: string,
  state: ExecutorLocalState,
  expectedState?: ExecutorLocalState,
  dependencies: ExecutorStateSaveDependencies = {},
): Promise<void> => {
  await assertSecureDirectory(stateDir)
  await withStateMutationLock(stateDir, async () => {
    const currentState = await loadExecutorState(stateDir).catch((error: unknown) => {
      if (missing(error)) return null
      throw error
    })
    if (expectedState === undefined) {
      if (currentState !== null) throw new Error('Executor state already exists.')
    } else if (
      currentState === null
      || canonicalExecutorJson(currentState) !== canonicalExecutorJson(expectedState)
    ) {
      throw new Error('Executor state changed before this update could be saved.')
    }
    const grantPath = deepTestSourceGrantPath(stateDir)
    const executionGrantPath = deepTestExecutionGrantPath(stateDir)
    const nextGrant = sourceGrantFor(state)
    const currentGrant = await loadExecutorDeepTestSourceGrant(grantPath).catch(() => null)
    const sourceGrantChanged = currentState === null
      || !sameSourceGrant(sourceGrantFor(currentState), nextGrant)
    const validCurrentGrant = currentGrant !== null && sameSourceGrant(currentGrant, nextGrant)
    if (sourceGrantChanged || !validCurrentGrant) await removeOwnerOnlyFile(grantPath)
    const nextExecutionGrant = (() => {
      try { return executionGrantFor(state) } catch { return null }
    })()
    const currentExecutionGrant = await loadExecutorDeepTestExecutionGrant(executionGrantPath).catch(() => null)
    if (
      nextExecutionGrant === null
      || currentExecutionGrant === null
      || !sameExecutionGrant(currentExecutionGrant, nextExecutionGrant)
    ) await removeOwnerOnlyFile(executionGrantPath)
    const replaceJson = dependencies.replaceJson ?? replaceOwnerOnlyJson
    await replaceJson(statePath(stateDir), state)
    if (sourceGrantChanged) await replaceJson(grantPath, nextGrant)
  })
}

/** Remove the source grant before deleting the authoritative paired state. */
export const clearExecutorState = async (stateDir: string): Promise<void> => {
  await assertSecureDirectory(stateDir)
  await withStateMutationLock(stateDir, async () => {
    await removeOwnerOnlyFile(deepTestExecutionGrantPath(stateDir))
    await removeOwnerOnlyFile(deepTestSourceGrantPath(stateDir))
    await removeOwnerOnlyFile(statePath(stateDir))
  })
}

/** Load pairing material prepared before the enrollment request leaves this host. */
export const loadExecutorPreparedPairing = async (
  stateDir: string,
): Promise<ExecutorPreparedPairing | null> => {
  const path = pairingPath(stateDir)
  await assertSecureDirectory(stateDir)
  try {
    await assertOwnerOnly(path, 'file')
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!validPreparedPairing(parsed)) throw new Error('Executor pairing state is malformed.')
    // An unfinished pairing from before folders had names carries one root;
    // migrate it the same way the state file is migrated.
    const rest = { ...parsed } as ExecutorPreparedPairing & { workspaceRoot?: string }
    delete rest.workspaceRoot
    const workspaceFolders = migratedWorkspaceFolders(parsed as LegacySingleRootShape)
    if (workspaceFolders === null) throw new Error('Executor pairing state is malformed.')
    return { ...rest, workspaceFolders }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** Persist the key and exact signed request before the server can reserve it. */
export const saveExecutorPreparedPairing = async (
  stateDir: string,
  prepared: ExecutorPreparedPairing,
): Promise<void> => {
  await assertSecureDirectory(stateDir)
  await replaceOwnerOnlyJson(pairingPath(stateDir), prepared)
}

export const clearExecutorPreparedPairing = async (stateDir: string): Promise<void> => {
  const path = pairingPath(stateDir)
  try {
    await assertOwnerOnly(path, 'file')
    await unlink(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/**
 * Daemon-owned scratch state lives beside the owner-only key file, never below
 * the paired workspace. A caller may safely derive child directories from this
 * returned canonical path without making any user-selected path writable.
 */
export const ensureExecutorRuntimeDirectory = async (stateDir: string): Promise<string> => {
  await assertSecureDirectory(stateDir)
  return ensureOwnerOnlyStateDirectory(resolve(stateDir, RUNTIME_DIRECTORY))
}

export {
  DEEPTEST_SOURCE_GRANT_FILE,
  DEEPTEST_EXECUTION_GRANT_FILE,
  deepTestSourceGrantPath,
  deepTestExecutionGrantPath,
  loadExecutorDeepTestSourceGrant,
  loadExecutorDeepTestExecutionGrant,
  publishExecutorDeepTestSourceGrant,
  publishExecutorDeepTestExecutionGrant,
  revokeExecutorDeepTestExecutionGrant,
} from './deeptest-grants.js'
export {
  type ExecutorBrowserSandboxConfig,
  type ExecutorCodexSandboxConfig,
  type ExecutorLocalState,
  type ExecutorDeepTestSourceGrant,
  type ExecutorDeepTestExecutionGrant,
  type ExecutorGuestVmExecutionConfig,
  type ExecutorDeepTestExecutionGrantOptIn,
  type ExecutorStateSaveDependencies,
  type ExecutorPreparedPairing,
} from './executor-state-types.js'
