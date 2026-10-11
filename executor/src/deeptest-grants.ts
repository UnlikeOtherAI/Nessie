import { readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import {
  ExecutorIdSchema,
  ExecutorNonEmptyCommandAllowlistSchema,
  ExecutorProfileSchema,
  ExecutorWorkspaceFolderNamesSchema,
  ImplementedExecutorOperationKeySchema,
} from '@nessie/schemas'
import { replaceOwnerOnlyJson } from './owner-only-json.js'
import {
  type ExecutorLocalState,
  type ExecutorDeepTestSourceGrant,
  type ExecutorDeepTestExecutionGrant,
  type ExecutorDeepTestExecutionGrantOptIn,
} from './executor-state-types.js'
import {
  type LegacySingleRootShape,
  migratedWorkspaceFolders,
  exactKeys,
  validPositiveInteger,
  validAbsoluteLocalPath,
} from './executor-state-validation.js'
import {
  assertOwnerOnly,
  assertSecureDirectory,
  missing,
  removeOwnerOnlyFile,
  withStateMutationLock,
} from './state-file-security.js'
import { loadExecutorState } from './state-store.js'
export const DEEPTEST_SOURCE_GRANT_FILE = 'deeptest-source-grant.json'
export const DEEPTEST_EXECUTION_GRANT_FILE = 'deeptest-execution-grant.json'
export const deepTestSourceGrantPath = (stateDir: string): string =>
  resolve(stateDir, DEEPTEST_SOURCE_GRANT_FILE)
export const deepTestExecutionGrantPath = (stateDir: string): string =>
  resolve(stateDir, DEEPTEST_EXECUTION_GRANT_FILE)

const parseDeepTestSourceGrant = (value: unknown): ExecutorDeepTestSourceGrant => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid grant')
  const grant = value as Record<string, unknown>
  if (
    !exactKeys(grant, ['descriptor', 'executorId', 'workspaceFolders'])
    // A grant file published by a companion that predates named folders. The
    // DeepTest adapter is a separate process and may load one, so it is read
    // through the same migration as the state file rather than refused.
    && !exactKeys(grant, ['descriptor', 'executorId', 'workspaceRoot'])
  ) throw new Error('invalid grant')
  const workspaceFolders = migratedWorkspaceFolders(grant as LegacySingleRootShape)
  if (workspaceFolders === null) throw new Error('invalid grant')
  if (!grant.descriptor || typeof grant.descriptor !== 'object' || Array.isArray(grant.descriptor)) {
    throw new Error('invalid grant')
  }
  const descriptor = grant.descriptor as Record<string, unknown>
  // The allowlist and the folder names are each carried only when the policy has
  // them, so every combination of those two optional keys is a valid key set. A
  // child that receives no allowlist runs no command, which is the same refusal
  // the daemon makes.
  const descriptorKeys = new Set(Object.keys(descriptor))
  for (const optional of ['commandAllowlist', 'workspaceFolders']) descriptorKeys.delete(optional)
  if (
    descriptorKeys.size !== 4
    || !['limits', 'operationKeys', 'profiles', 'revision'].every((key) => descriptorKeys.has(key))
  ) throw new Error('invalid grant')
  if (
    descriptor.commandAllowlist !== undefined
    && !ExecutorNonEmptyCommandAllowlistSchema.safeParse(descriptor.commandAllowlist).success
  ) throw new Error('invalid grant')
  if (
    descriptor.workspaceFolders !== undefined
    && !ExecutorWorkspaceFolderNamesSchema.safeParse(descriptor.workspaceFolders).success
  ) throw new Error('invalid grant')
  if (!descriptor.limits || typeof descriptor.limits !== 'object' || Array.isArray(descriptor.limits)) {
    throw new Error('invalid grant')
  }
  const limits = descriptor.limits as Record<string, unknown>
  if (
    !exactKeys(limits, ['maxCommandRuntimeSeconds', 'maxResultBytes', 'maxSessions'])
    || !validPositiveInteger(limits.maxCommandRuntimeSeconds)
    || !validPositiveInteger(limits.maxResultBytes)
    || !validPositiveInteger(limits.maxSessions)
    || !validPositiveInteger(descriptor.revision)
    || !Array.isArray(descriptor.operationKeys)
    || descriptor.operationKeys.length < 1
    || descriptor.operationKeys.length > 16
    || !descriptor.operationKeys.every((key) => ImplementedExecutorOperationKeySchema.safeParse(key).success)
    || !Array.isArray(descriptor.profiles)
    || descriptor.profiles.length < 1
    || descriptor.profiles.length > 2
    || !descriptor.profiles.every((profile) => ExecutorProfileSchema.safeParse(profile).success)
    || !ExecutorIdSchema.safeParse(grant.executorId).success
  ) throw new Error('invalid grant')
  return {
    descriptor: descriptor as unknown as ExecutorDeepTestSourceGrant['descriptor'],
    executorId: grant.executorId as string,
    workspaceFolders,
  }
}

const parseDeepTestExecutionGrant = (value: unknown): ExecutorDeepTestExecutionGrant => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid grant')
  const grant = value as Record<string, unknown>
  if (
    !exactKeys(grant, ['browser', 'descriptor', 'executorId', 'runtime', 'workspaceFolders'])
    && !exactKeys(grant, ['browser', 'descriptor', 'executorId', 'runtime', 'workspaceRoot'])
  ) throw new Error('invalid grant')
  const source = parseDeepTestSourceGrant({
    descriptor: grant.descriptor,
    executorId: grant.executorId,
    ...(grant.workspaceFolders === undefined
      ? { workspaceRoot: grant.workspaceRoot }
      : { workspaceFolders: grant.workspaceFolders }),
  })
  if (!grant.browser || typeof grant.browser !== 'object' || Array.isArray(grant.browser)) {
    throw new Error('invalid grant')
  }
  const browser = grant.browser as Record<string, unknown>
  if (
    !exactKeys(browser, ['allowedOrigins'])
    || !Array.isArray(browser.allowedOrigins)
    || browser.allowedOrigins.some((origin) => typeof origin !== 'string' || origin.includes('\0'))
    || !grant.runtime || typeof grant.runtime !== 'object' || Array.isArray(grant.runtime)
  ) throw new Error('invalid grant')
  const runtime = grant.runtime as Record<string, unknown>
  if (
    !exactKeys(runtime, ['guestInitrdBuilderPath', 'guestRuntimeBundlePath', 'kernelPath', 'vmHelperPath'])
    || !validAbsoluteLocalPath(runtime.guestInitrdBuilderPath)
    || !validAbsoluteLocalPath(runtime.guestRuntimeBundlePath)
    || !validAbsoluteLocalPath(runtime.kernelPath)
    || !validAbsoluteLocalPath(runtime.vmHelperPath)
  ) throw new Error('invalid grant')
  return { ...source, browser: { allowedOrigins: [...browser.allowedOrigins] as string[] }, runtime: runtime as ExecutorDeepTestExecutionGrant['runtime'] }
}

export const sourceGrantFor = (state: ExecutorLocalState): ExecutorDeepTestSourceGrant => ({
  descriptor: {
    ...(state.descriptor.commandAllowlist?.length
      ? { commandAllowlist: [...state.descriptor.commandAllowlist] }
      : {}),
    limits: {
      maxCommandRuntimeSeconds: state.descriptor.limits.maxCommandRuntimeSeconds,
      maxResultBytes: state.descriptor.limits.maxResultBytes,
      maxSessions: state.descriptor.limits.maxSessions,
    },
    operationKeys: [...state.descriptor.operationKeys],
    profiles: [...state.descriptor.profiles],
    revision: state.descriptor.revision,
    ...(state.descriptor.workspaceFolders?.length
      ? { workspaceFolders: [...state.descriptor.workspaceFolders] }
      : {}),
  },
  executorId: state.executorId,
  workspaceFolders: state.workspaceFolders.map((folder) => ({ ...folder })),
})

export const executionGrantFor = (state: ExecutorLocalState): ExecutorDeepTestExecutionGrant => {
  const browserSandbox = state.browserSandbox
  const hasActiveExecution = state.descriptor.operationKeys.includes('command.run')
    || ['browser.open', 'browser.observe', 'browser.act'].some(
      (operation) => state.descriptor.operationKeys.includes(operation),
    )
  if (!browserSandbox || !hasActiveExecution) {
    throw new Error('An active DeepTest execution grant requires configured local VM execution operations.')
  }
  return {
    ...sourceGrantFor(state),
    browser: { allowedOrigins: [...browserSandbox.allowedOrigins] },
    runtime: {
      guestInitrdBuilderPath: browserSandbox.guestInitrdBuilderPath,
      guestRuntimeBundlePath: browserSandbox.guestRuntimeBundlePath,
      kernelPath: browserSandbox.kernelPath,
      vmHelperPath: browserSandbox.vmHelperPath,
    },
  }
}

export const sameSourceGrant = (
  left: ExecutorDeepTestSourceGrant,
  right: ExecutorDeepTestSourceGrant,
): boolean => (
  left.executorId === right.executorId
  && left.workspaceFolders.length === right.workspaceFolders.length
  && left.workspaceFolders.every((folder, index) => (
    folder.name === right.workspaceFolders[index]?.name
    && folder.path === right.workspaceFolders[index]?.path
  ))
  && left.descriptor.revision === right.descriptor.revision
  && left.descriptor.limits.maxCommandRuntimeSeconds
    === right.descriptor.limits.maxCommandRuntimeSeconds
  && left.descriptor.limits.maxResultBytes === right.descriptor.limits.maxResultBytes
  && left.descriptor.limits.maxSessions === right.descriptor.limits.maxSessions
  && left.descriptor.operationKeys.length === right.descriptor.operationKeys.length
  && left.descriptor.operationKeys.every((key, index) => key === right.descriptor.operationKeys[index])
  && left.descriptor.profiles.length === right.descriptor.profiles.length
  && left.descriptor.profiles.every((profile, index) => profile === right.descriptor.profiles[index])
)

export const sameExecutionGrant = (
  left: ExecutorDeepTestExecutionGrant,
  right: ExecutorDeepTestExecutionGrant,
): boolean => (
  sameSourceGrant(left, right)
  && left.browser.allowedOrigins.length === right.browser.allowedOrigins.length
  && left.browser.allowedOrigins.every((origin, index) => origin === right.browser.allowedOrigins[index])
  && left.runtime.guestInitrdBuilderPath === right.runtime.guestInitrdBuilderPath
  && left.runtime.guestRuntimeBundlePath === right.runtime.guestRuntimeBundlePath
  && left.runtime.kernelPath === right.runtime.kernelPath
  && left.runtime.vmHelperPath === right.runtime.vmHelperPath
)

export const loadExecutorDeepTestSourceGrant = async (
  sourceGrantFile: string,
): Promise<ExecutorDeepTestSourceGrant> => {
  if (
    !isAbsolute(sourceGrantFile)
    || basename(sourceGrantFile) !== DEEPTEST_SOURCE_GRANT_FILE
    || sourceGrantFile.includes('\0')
  ) throw new Error('The DeepTest source grant must be its absolute published grant file.')
  const path = resolve(sourceGrantFile)
  await assertOwnerOnly(dirname(path), 'directory')
  await assertOwnerOnly(path, 'file')
  try {
    return parseDeepTestSourceGrant(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if (missing(error)) throw error
    throw new Error('The DeepTest source grant is malformed.')
  }
}

export const loadExecutorDeepTestExecutionGrant = async (
  executionGrantFile: string,
): Promise<ExecutorDeepTestExecutionGrant> => {
  if (
    !isAbsolute(executionGrantFile)
    || basename(executionGrantFile) !== DEEPTEST_EXECUTION_GRANT_FILE
    || executionGrantFile.includes('\0')
  ) throw new Error('The DeepTest execution grant must be its absolute published grant file.')
  const path = resolve(executionGrantFile)
  await assertOwnerOnly(dirname(path), 'directory')
  await assertOwnerOnly(path, 'file')
  try {
    return parseDeepTestExecutionGrant(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if (missing(error)) throw error
    throw new Error('The DeepTest execution grant is malformed.')
  }
}

/** Explicit migration/recovery doorway for a pre-grant paired state. */
export const publishExecutorDeepTestSourceGrant = async (stateDir: string): Promise<string> => {
  await assertSecureDirectory(stateDir)
  return await withStateMutationLock(stateDir, async () => {
    await removeOwnerOnlyFile(deepTestSourceGrantPath(stateDir))
    const state = await loadExecutorState(stateDir)
    const path = deepTestSourceGrantPath(stateDir)
    await replaceOwnerOnlyJson(path, sourceGrantFor(state))
    return path
  })
}

/**
 * Publish a separate capability only after the owner explicitly opts into
 * active testing. Possessing a source grant cannot call or imply this action.
 */
export const publishExecutorDeepTestExecutionGrant = async (
  stateDir: string,
  optIn: ExecutorDeepTestExecutionGrantOptIn,
): Promise<string> => {
  if (optIn.activeTesting !== true || Object.keys(optIn).length !== 1) {
    throw new Error('Publishing a DeepTest execution grant requires explicit active-testing opt-in.')
  }
  await assertSecureDirectory(stateDir)
  return await withStateMutationLock(stateDir, async () => {
    const state = await loadExecutorState(stateDir)
    const sourceGrant = await loadExecutorDeepTestSourceGrant(deepTestSourceGrantPath(stateDir)).catch(() => null)
    if (sourceGrant === null || !sameSourceGrant(sourceGrant, sourceGrantFor(state))) {
      throw new Error('A current DeepTest source grant is required before active execution can be published.')
    }
    const path = deepTestExecutionGrantPath(stateDir)
    await removeOwnerOnlyFile(path)
    await replaceOwnerOnlyJson(path, executionGrantFor(state))
    return path
  })
}

export const revokeExecutorDeepTestExecutionGrant = async (stateDir: string): Promise<void> => {
  await assertSecureDirectory(stateDir)
  await withStateMutationLock(stateDir, async () => {
    await removeOwnerOnlyFile(deepTestExecutionGrantPath(stateDir))
  })
}
