import { PlaywrightBrowserConfigurationSchema } from './playwright-browser-configuration.js'
import { isAbsolute } from 'node:path'
import {
  EXECUTOR_WORKSPACE_FOLDER_MAXIMUM,
  ExecutorEnrollmentRequestSchema,
  ExecutorWorkspaceFolderNamesSchema,
  executorWorkspaceFolderNameIsLegal,
} from '@nessie/schemas'
import { assertExecutorLocalMcpServers, type ExecutorLocalMcpServer } from './mcp-servers.js'
import {
  assertExecutorWorkspaceFolders,
  deriveExecutorWorkspaceFolderName,
  type ExecutorWorkspaceFolder,
} from './workspace-folders.js'
import {
  type ExecutorBrowserSandboxConfig,
  type ExecutorCodexSandboxConfig,
  type ExecutorLocalState,
  type ExecutorPreparedPairing,
} from './executor-state-types.js'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const validLocalInferenceState = (value: unknown): value is NonNullable<ExecutorLocalState['localInference']> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (
    !exactKeys(record, ['connectionEpoch', 'hostId', 'organizationId', 'receiptJournalKey'])
    || typeof record.connectionEpoch !== 'string'
    || !/^[1-9][0-9]{0,18}$/.test(record.connectionEpoch)
    || typeof record.hostId !== 'string'
    || !UUID.test(record.hostId)
    || typeof record.organizationId !== 'string'
    || !UUID.test(record.organizationId)
    || typeof record.receiptJournalKey !== 'string'
  ) return false
  try {
    return Buffer.from(record.receiptJournalKey, 'base64url').byteLength === 32
  } catch {
    return false
  }
}

/**
 * A state or grant file written before folders had names. It carries one
 * `workspaceRoot`; everything downstream reads `workspaceFolders`, so the
 * migration happens once, on read, in `migratedWorkspaceFolders`. Nothing
 * rewrites the file for its own sake — the next ordinary save normalizes it.
 */
export type LegacySingleRootShape = { workspaceFolders?: unknown; workspaceRoot?: unknown }

export const migratedWorkspaceFolders = (value: LegacySingleRootShape): ExecutorWorkspaceFolder[] | null => {
  if (Array.isArray(value.workspaceFolders)) {
    if (value.workspaceRoot !== undefined) return null
    const folders = value.workspaceFolders
    if (folders.length < 1 || folders.length > EXECUTOR_WORKSPACE_FOLDER_MAXIMUM) return null
    const parsed: ExecutorWorkspaceFolder[] = []
    for (const folder of folders) {
      if (
        !folder
        || typeof folder !== 'object'
        || Array.isArray(folder)
        || !exactKeys(folder as Record<string, unknown>, ['name', 'path'])
        || typeof (folder as ExecutorWorkspaceFolder).name !== 'string'
        || !validAbsoluteLocalPath((folder as ExecutorWorkspaceFolder).path)
        || !executorWorkspaceFolderNameIsLegal((folder as ExecutorWorkspaceFolder).name)
      ) return null
      parsed.push({
        name: (folder as ExecutorWorkspaceFolder).name,
        path: (folder as ExecutorWorkspaceFolder).path,
      })
    }
    if (!ExecutorWorkspaceFolderNamesSchema.safeParse(parsed.map((folder) => folder.name)).success) {
      return null
    }
    // The same set rules the write path enforces, re-checked on read: a file that
    // somehow holds two folders where one contains the other would give one file
    // two names, and this refuses to load it rather than serving it.
    try {
      assertExecutorWorkspaceFolders(parsed)
    } catch {
      return null
    }
    return parsed
  }
  if (!validAbsoluteLocalPath(value.workspaceRoot)) return null
  return [{ name: deriveExecutorWorkspaceFolderName(value.workspaceRoot), path: value.workspaceRoot }]
}

export const validBrowserSandbox = (value: unknown): value is ExecutorBrowserSandboxConfig => (
  Boolean(value)
  && typeof value === 'object'
  && !Array.isArray(value)
  && Array.isArray((value as ExecutorBrowserSandboxConfig).allowedOrigins)
  && (value as ExecutorBrowserSandboxConfig).allowedOrigins.every((origin) => typeof origin === 'string')
  && typeof (value as ExecutorBrowserSandboxConfig).guestInitrdBuilderPath === 'string'
  && typeof (value as ExecutorBrowserSandboxConfig).guestRuntimeBundlePath === 'string'
  && typeof (value as ExecutorBrowserSandboxConfig).kernelPath === 'string'
  && typeof (value as ExecutorBrowserSandboxConfig).vmHelperPath === 'string'
)

export const validCodexSandbox = (value: unknown): value is ExecutorCodexSandboxConfig => (
  Boolean(value)
  && typeof value === 'object'
  && !Array.isArray(value)
  && typeof (value as ExecutorCodexSandboxConfig).codexAuthProfilePath === 'string'
  && typeof (value as ExecutorCodexSandboxConfig).guestInitrdBuilderPath === 'string'
  && typeof (value as ExecutorCodexSandboxConfig).guestRuntimeBundlePath === 'string'
  && typeof (value as ExecutorCodexSandboxConfig).kernelPath === 'string'
  && typeof (value as ExecutorCodexSandboxConfig).vmHelperPath === 'string'
)

/**
 * The named-server set from the state file, checked against the same rules
 * the write path enforces: a file that fails them is malformed, never
 * repaired, because a launch spec that drifted from what a person reviewed
 * must not quietly become a different one.
 */
export const parseLocalMcpServers = (value: unknown): ExecutorLocalMcpServer[] | null => {
  if (!Array.isArray(value)) return null
  const servers: ExecutorLocalMcpServer[] = []
  for (const entry of value) {
    if (
      !entry
      || typeof entry !== 'object'
      || Array.isArray(entry)
    ) return null
    const candidate = entry as Record<string, unknown>
    const keys = Object.keys(candidate)
    if (
      !keys.includes('name')
      || !keys.includes('command')
      || keys.some((key) => !['name', 'command', 'cwd', 'env', 'browser'].includes(key))
      || typeof candidate.name !== 'string'
      || !Array.isArray(candidate.command)
      || candidate.command.some((part) => typeof part !== 'string')
      || (candidate.cwd !== undefined && typeof candidate.cwd !== 'string')
      || (candidate.env !== undefined && (
        !candidate.env
        || typeof candidate.env !== 'object'
        || Array.isArray(candidate.env)
        || Object.values(candidate.env).some((envValue) => typeof envValue !== 'string')
      ))
    ) return null
    servers.push({
      ...(candidate.browser === undefined ? {} : {
        browser: PlaywrightBrowserConfigurationSchema.parse(candidate.browser),
      }),
      name: candidate.name,
      command: [...candidate.command] as string[],
      ...(candidate.cwd === undefined ? {} : { cwd: candidate.cwd as string }),
      ...(candidate.env === undefined ? {} : { env: { ...(candidate.env as Record<string, string>) } }),
    })
  }
  try {
    return [...assertExecutorLocalMcpServers(servers)]
  } catch {
    return null
  }
}

export const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const present = Object.keys(value)
  return present.length === keys.length && keys.every((key) => key in value)
}

export const validPositiveInteger = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0

export const validAbsoluteLocalPath = (value: unknown): value is string =>
  typeof value === 'string' && isAbsolute(value) && !value.includes('\0')

export const validPreparedPairing = (value: unknown): value is ExecutorPreparedPairing => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prepared = value as Partial<ExecutorPreparedPairing>
  return (
    typeof prepared.apiBaseUrl === 'string'
    && typeof prepared.enrollmentId === 'string'
    && typeof prepared.machinePrivateKey === 'string'
    && migratedWorkspaceFolders(value as LegacySingleRootShape) !== null
    && ExecutorEnrollmentRequestSchema.safeParse(prepared.request).success
  )
}
