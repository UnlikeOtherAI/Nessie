import { type ExecutorCodingSessionsFacts, type ExecutorEnrollmentRequest } from '@nessie/schemas'
import { type LocalCommandPolicy } from './command-policy.js'
import { type ExecutorLocalMcpServer } from './mcp-servers.js'
import { type ExecutorWorkspaceFolder } from './workspace-folders.js'
export type ExecutorBrowserSandboxConfig = {
  allowedOrigins: string[]
  guestInitrdBuilderPath: string
  guestRuntimeBundlePath: string
  kernelPath: string
  vmHelperPath: string
}

/**
 * Local-only Codex configuration. `codexAuthProfilePath` is an owner-private
 * source file, never its contents; a session copies it into a transient guest
 * initrd and removes that copy when the VM stops.
 */
export type ExecutorCodexSandboxConfig = {
  codexAuthProfilePath: string
  guestInitrdBuilderPath: string
  guestRuntimeBundlePath: string
  kernelPath: string
  vmHelperPath: string
}

export type ExecutorLocalState = {
  commandPolicy?: LocalCommandPolicy
  apiBaseUrl: string
  connectionEpoch?: string
  descriptor: {
    browserTargets?: import('@nessie/schemas').ExecutorBrowserTargetFacts[]
    /**
     * The programs `command.run` may start. Absent means the policy has never
     * named one, which permits nothing — see `executorCommandAllowlistPermits`.
     */
    commandAllowlist?: string[]
    limits: { maxCommandRuntimeSeconds: number; maxResultBytes: number; maxSessions: number }
    operationKeys: string[]
    profiles: string[]
    revision: number
    /**
     * The local MCP server names this revision fronts. Absent means the
     * policy fronts none, which refuses both MCP operations — the fail-closed
     * reading an empty array could not express.
     */
    mcpServers?: string[]
    /**
     * What the built-in coding-sessions bridge may do. Present exactly when
     * `mcpServers` below holds the executor's own generated bridge entry,
     * pinned to the same configuration digest.
     */
    codingSessions?: ExecutorCodingSessionsFacts
    /**
     * The folder names this revision exposes. Absent means the descriptor was
     * signed before folders had names and describes exactly one folder; see the
     * field's comment in `@nessie/schemas`, which explains why synthesizing a
     * name for those would break every existing pairing at connect.
     */
    workspaceFolders?: string[]
  }
  executorId: string
  machinePrivateKey: string
  machinePublicKey: string
  /**
   * Pairing-owned identity for the optional local Ollama host. The receipt key
   * lives exclusively in this owner-only state, never in a workspace grant or
   * ordinary executor descriptor.
   */
  localInference?: {
    connectionEpoch: string
    hostId: string
    organizationId: string
    receiptJournalKey: string
  }
  /** Verified owner-only path to the separately packaged native helper. */
  nativeHelperPath?: string
  /** Local-only browser VM configuration; it is never supplied by Nessie. */
  browserSandbox?: ExecutorBrowserSandboxConfig
  /** Local-only Codex VM configuration; it is never supplied by Nessie. */
  codexSandbox?: ExecutorCodexSandboxConfig
  /**
   * How this host starts each MCP server the policy names. The launch specs
   * are local for the same reason the folder paths are: only the names reach
   * Nessie, through the descriptor. Absent when the policy names none.
   */
  mcpServers?: ExecutorLocalMcpServer[]
  /**
   * The canonical read-only host directories this executor is paired against,
   * each under a short name that is the first segment of every workspace path.
   * Host paths are local: only the names reach Nessie, through the descriptor.
   */
  workspaceFolders: ExecutorWorkspaceFolder[]
}

/** Credential-free projection that a source-only child may read. */
export type ExecutorDeepTestSourceGrant = Pick<
  ExecutorLocalState,
  'descriptor' | 'executorId' | 'workspaceFolders'
>

/**
 * Credential-free local execution capability. This is deliberately separate
 * from source access: publishing it requires an explicit active-testing opt-in.
 * The browser policy and VM paths are local execution inputs, never targets or
 * browser-profile state.
 */
export type ExecutorDeepTestExecutionGrant = ExecutorDeepTestSourceGrant & {
  browser: { allowedOrigins: string[] }
  runtime: {
    guestInitrdBuilderPath: string
    guestRuntimeBundlePath: string
    kernelPath: string
    vmHelperPath: string
  }
}

/** The VM managers never need paired credentials or control-plane metadata. */
export type ExecutorGuestVmExecutionConfig = Pick<ExecutorLocalState, 'descriptor' | 'workspaceFolders' | 'commandPolicy'> & {
  browserSandbox?: ExecutorBrowserSandboxConfig
}

/** A literal is required so callers cannot publish by accidentally passing a truthy value. */
export type ExecutorDeepTestExecutionGrantOptIn = { activeTesting: true }

export type ExecutorStateSaveDependencies = {
  replaceJson?: (path: string, value: unknown) => Promise<void>
}

export type ExecutorPreparedPairing = {
  apiBaseUrl: string
  enrollmentId: string
  machinePrivateKey: string
  request: ExecutorEnrollmentRequest
  workspaceFolders: ExecutorWorkspaceFolder[]
}
