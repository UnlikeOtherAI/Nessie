import {
  EXECUTOR_COMMAND_ALLOWLIST_MAXIMUM,
  EXECUTOR_WORKSPACE_ONLY_OPERATION_KEYS,
  ExecutorCommandAllowlistSchema,
  formatExecutorCommandPattern,
  parseExecutorCommandPattern,
  ImplementedExecutorOperationKeySchema,
} from '@nessie/schemas'
import { browserFacts } from './playwright-browser-configuration.js'
import { localCommandPolicyOf, parseLocalCommandPolicy, type LocalCommandPolicy } from './command-policy.js'
import { planCodingSessions, type CodingSessionsRequest } from './coding-sessions-policy.js'
import { assertHostSupportsOperations } from './descriptor.js'
import { compileExecutorEgressPolicy } from './egress-policy.js'
import { verifyPrivateCodexAuthProfile, verifyPrivateGuestVmFile } from './guest-vm-artifacts.js'
import { verifyGuestRuntimeBundle } from './guest-runtime-bundle.js'
import { detectExecutorHost, type ExecutorHost } from './host-platform.js'
import { executorLocalMcpServerNames, type ExecutorLocalMcpServer } from './mcp-servers.js'
import { verifyNativeHelperPath } from './native-helper.js'
import {
  saveExecutorState,
  type ExecutorBrowserSandboxConfig,
  type ExecutorCodexSandboxConfig,
  type ExecutorLocalState,
} from './state-store.js'
import {
  assertExecutorWorkspaceFolderName,
  assertExecutorWorkspaceFolders,
  executorWorkspaceFolderNames,
  type ExecutorWorkspaceFolder,
} from './workspace-folders.js'
import { configureWorkspaceFolderPath } from './workspace.js'
import { assertWorkspaceMayChange } from './workspace-retirement.js'
import { sameWorkspaceFolders } from './pair.js'
/**
 * Canonicalise every paired folder, then check the set as a whole. Both halves
 * matter: a folder is only accepted as a real, ordinary, link-free directory,
 * and the set is only accepted when no name repeats and no folder contains
 * another — two rules that can only be checked after canonicalisation, because
 * a symbolic link could otherwise hide a nesting the names deny.
 */
export const configureExecutorWorkspaceFolders = async (
  requested: readonly ExecutorWorkspaceFolder[],
): Promise<ExecutorWorkspaceFolder[]> => {
  for (const folder of requested) assertExecutorWorkspaceFolderName(folder.name)
  const folders = await Promise.all(requested.map(async (folder) => ({
    name: folder.name,
    path: await configureWorkspaceFolderPath(folder.path),
  })))
  assertExecutorWorkspaceFolders(folders)
  return folders
}

/** The daemon-owned copy-on-write bundle, named once in `@nessie/schemas`. */
export const COW_WORKSPACE_OPERATION_KEYS = EXECUTOR_WORKSPACE_ONLY_OPERATION_KEYS

const PROMOTION_OPERATION_KEY = 'workspace.promote' as const
export const BROWSER_OPERATION_KEYS = ['browser.open', 'browser.observe', 'browser.act'] as const
// Do not advertise the connected-Chrome daemon backend until the API/worker
// proves an interactive owner-private run and records observation provenance.
// Keeping this deny here makes an incomplete control-plane integration inert.
const CONNECTED_BROWSER_OPERATION_KEYS = [
  'browser.connected.open',
  'browser.connected.observe',
  'browser.connected.act',
] as const
export const CODING_OPERATION_KEYS = ['coding.launch', 'coding.observe'] as const
export const COMMAND_OPERATION_KEY = 'command.run' as const
export const MCP_OPERATION_KEYS = ['mcp.tools', 'mcp.call'] as const

type GuestVmArtifactInput = {
  guestInitrdBuilderPath: string
  guestRuntimeBundlePath: string
  kernelPath: string
  vmHelperPath: string
}

type VerifiedGuestVmArtifacts = GuestVmArtifactInput & {
  runtime: Awaited<ReturnType<typeof verifyGuestRuntimeBundle>>
}

const verifyGuestVmArtifacts = async (
  input: GuestVmArtifactInput,
): Promise<VerifiedGuestVmArtifacts> => {
  const [guestInitrdBuilderPath, kernelPath, vmHelperPath, runtime] = await Promise.all([
    verifyPrivateGuestVmFile(input.guestInitrdBuilderPath, true),
    verifyPrivateGuestVmFile(input.kernelPath, false),
    verifyPrivateGuestVmFile(input.vmHelperPath, true),
    verifyGuestRuntimeBundle(input.guestRuntimeBundlePath),
  ])
  return {
    guestInitrdBuilderPath,
    guestRuntimeBundlePath: runtime.root,
    kernelPath,
    runtime,
    vmHelperPath,
  }
}

export const initialLocalPolicy = {
  limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 65_536, maxSessions: 1 },
  // File writes land in daemon-owned COW scratch. No host promotion is present
  // until a person explicitly enables its separately verified helper policy.
  operationKeys: [...COW_WORKSPACE_OPERATION_KEYS],
  profiles: ['workspace_sandbox'],
  revision: 1,
}

/**
 * The permitted commands, normalised and in one canonical order so that
 * re-stating the same policy — or typing two spaces — is not a new revision
 * for a person to review. Unparseable entries are refused rather than quietly
 * dropped: a list that does not say what its author wrote is worse than none.
 */
const configuredCommandAllowlist = (requested: readonly string[]): string[] => {
  const parsed = ExecutorCommandAllowlistSchema.safeParse([...requested])
  if (!parsed.success) {
    throw new Error(
      'A permitted command is a program the guest resolves through its fixed PATH, '
      + 'optionally followed by arguments and a trailing "*" — for example "git *" or '
      + `"npm run *". Paths, shells and a leading "*" are refused, at most ${
        EXECUTOR_COMMAND_ALLOWLIST_MAXIMUM
      } entries.`,
    )
  }
  const normalised = parsed.data.map((entry) => {
    const pattern = parseExecutorCommandPattern(entry)
    // The schema just proved every entry parses; this keeps the compiler honest
    // without inventing a second refusal for a state that cannot happen.
    return pattern === undefined ? entry : formatExecutorCommandPattern(pattern)
  })
  if (new Set(normalised).size !== normalised.length) {
    throw new Error('Each permitted command is listed once.')
  }
  return normalised.sort()
}

const configuredOperationKeys = (
  requestedOperationKeys: string[],
  browserConfigured: boolean,
  codexConfigured: boolean,
  host: ExecutorHost,
  commandPolicy: LocalCommandPolicy,
  mcpServerCount: number,
): string[] => {
  const requested = new Set(requestedOperationKeys)
  if (requested.size === 0 || requested.size !== requestedOperationKeys.length) {
    throw new Error('Specify one or more distinct implemented executor operations.')
  }
  if ([...requested].some((operationKey) => (
    !ImplementedExecutorOperationKeySchema.safeParse(operationKey).success
  ))) {
    throw new Error('Only implemented workspace, command, browser, and coding operations may be configured.')
  }
  if (CONNECTED_BROWSER_OPERATION_KEYS.some((operationKey) => requested.has(operationKey))) {
    throw new Error('Connected Chrome is not yet available until the private-run disclosure gate is installed.')
  }
  const requestedBrowserOperations = BROWSER_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey))
  if (requestedBrowserOperations.length > 0 && requestedBrowserOperations.length !== BROWSER_OPERATION_KEYS.length) {
    throw new Error('browser.open, browser.observe, and browser.act must be enabled together.')
  }
  if (requestedBrowserOperations.length > 0 && !browserConfigured) {
    throw new Error('Configure the owner-only browser VM and allowed origins before enabling browser operations.')
  }
  if (requestedBrowserOperations.length > 0 && !requested.has('sandbox.stop')) {
    throw new Error('Browser operations require sandbox.stop.')
  }
  const requestedCodingOperations = CODING_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey))
  if (requestedCodingOperations.length > 0 && requestedCodingOperations.length !== CODING_OPERATION_KEYS.length) {
    throw new Error('coding.launch and coding.observe must be enabled together.')
  }
  if (requestedCodingOperations.length > 0 && !codexConfigured) {
    throw new Error('Configure the owner-only Codex VM and auth profile before enabling coding operations.')
  }
  if (requestedCodingOperations.length > 0 && (
    !requested.has('sandbox.stop') || !requested.has('workspace.review')
  )) {
    throw new Error('coding.launch and coding.observe require workspace.review and sandbox.stop.')
  }
  if (requested.has(COMMAND_OPERATION_KEY) && !browserConfigured) {
    throw new Error('Configure the owner-only guest VM before enabling command.run.')
  }
  if (requested.has(COMMAND_OPERATION_KEY) && (
    !requested.has('workspace.review') || !requested.has('sandbox.stop')
  )) {
    throw new Error('command.run requires workspace.review and sandbox.stop.')
  }
  // An enabled operation that can never succeed is a misconfiguration, not a
  // policy: with no permitted program, every command.run would be refused at
  // dispatch while the executor advertised the capability.
  if (requested.has(COMMAND_OPERATION_KEY) && commandPolicy.mode === 'allowlist' && commandPolicy.allowlist.length === 0) {
    throw new Error('Name at least one permitted program before enabling command.run.')
  }
  const requestedMcpOperations = MCP_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey))
  if (requestedMcpOperations.length > 0 && requestedMcpOperations.length !== MCP_OPERATION_KEYS.length) {
    throw new Error('mcp.tools and mcp.call must be enabled together.')
  }
  // Same misconfiguration rule as command.run: with no named server, every
  // MCP operation would be refused at dispatch while the executor advertised
  // the capability.
  if (requestedMcpOperations.length > 0 && mcpServerCount === 0) {
    throw new Error('Name at least one local MCP server before enabling mcp.tools and mcp.call.')
  }
  const operationKeys = [
    ...COW_WORKSPACE_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey)),
    ...(requested.has(COMMAND_OPERATION_KEY) ? [COMMAND_OPERATION_KEY] : []),
    ...BROWSER_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey)),
    ...CODING_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey)),
    ...(requested.has(PROMOTION_OPERATION_KEY) ? [PROMOTION_OPERATION_KEY] : []),
    ...MCP_OPERATION_KEYS.filter((operationKey) => requested.has(operationKey)),
  ]
  // The same refusal the descriptor build makes, raised here so a person
  // proposing a policy hears it now instead of at the next connect.
  assertHostSupportsOperations(host, operationKeys, profilesForOperationKeys(operationKeys))
  return operationKeys
}

const profilesForOperationKeys = (operationKeys: string[]): string[] =>
  operationKeys.some((operationKey) => CODING_OPERATION_KEYS.includes(
    operationKey as typeof CODING_OPERATION_KEYS[number],
  ))
    ? ['workspace_sandbox', 'coding_session']
    : ['workspace_sandbox']

/**
 * Update the companion's locally enforced policy. Promotion additionally needs
 * an owner-verified native helper. This deliberately does not submit a
 * descriptor: the next connection signs and reports the new capabilities.
 * Machine resource permissions remain owned by this local configuration.
 *
 * An omitted `commandAllowlist` keeps the permitted programs the policy already
 * names — a caller changing operations does not silently disarm the list — and
 * an empty one clears them, which `command.run` then refuses.
 */
export const configureExecutorLocalPolicy = async (
  stateDir: string,
  state: ExecutorLocalState,
  requestedOperationKeys: string[],
  nativeHelperPath?: string,
  host: ExecutorHost = detectExecutorHost(),
  workspaceFolders: readonly ExecutorWorkspaceFolder[] = state.workspaceFolders,
  commandAllowlist?: readonly string[],
  // An omitted list keeps the named servers; an empty one removes them all,
  // which the operation check below then refuses while mcp.* stays enabled.
  mcpServers: readonly ExecutorLocalMcpServer[] = state.mcpServers ?? [],
  // The built-in coding-sessions bridge is never a named server: the executor
  // generates its entry from this, and its power facts join the descriptor.
  codingSessions: CodingSessionsRequest = {},
  commandPolicy?: LocalCommandPolicy,
): Promise<ExecutorLocalState> => {
  const permittedPrograms = configuredCommandAllowlist(commandAllowlist ?? state.descriptor.commandAllowlist ?? [])
  const localRules = commandPolicy !== undefined ? parseLocalCommandPolicy(commandPolicy)
    : commandAllowlist !== undefined
      ? parseLocalCommandPolicy({ ...localCommandPolicyOf(state), mode: 'allowlist', allowlist: permittedPrograms })
      : localCommandPolicyOf(state)
  const canonicalWorkspaceFolders = sameWorkspaceFolders(workspaceFolders, state.workspaceFolders)
    ? state.workspaceFolders
    : await configureExecutorWorkspaceFolders(workspaceFolders)
  if (!sameWorkspaceFolders(canonicalWorkspaceFolders, state.workspaceFolders)) {
    await assertWorkspaceMayChange(stateDir)
  }
  const bridge = await planCodingSessions({
    ...codingSessions,
    current: { facts: state.descriptor.codingSessions, servers: state.mcpServers },
    mcpServers,
    stateDir,
    workspaceFolders: canonicalWorkspaceFolders,
  })
  const namedMcpServers = bridge.servers
  const operationKeys = configuredOperationKeys(
    requestedOperationKeys,
    Boolean(state.browserSandbox),
    Boolean(state.codexSandbox),
    host,
    localRules,
    namedMcpServers.length,
  )
  const helper = nativeHelperPath
    ? await verifyNativeHelperPath(nativeHelperPath)
    : state.nativeHelperPath
  if (operationKeys.includes(PROMOTION_OPERATION_KEY) && !helper) {
    throw new Error('workspace.promote requires an owner-only native helper path.')
  }
  await bridge.persist(operationKeys)
  const next: ExecutorLocalState = {
    ...state,
    commandPolicy: localRules,
    // Local edits migrate legacy command rules out of the public descriptor.
    // The server receives capability facts, never the machine's launch rules.
    descriptor: {
      ...(namedMcpServers.some(server => server.browser)
        ? { browserTargets: namedMcpServers.flatMap(server => browserFacts(server) ?? []) } : {}),
      ...(bridge.facts ? { codingSessions: bridge.facts } : {}),
      limits: state.descriptor.limits,
      ...(namedMcpServers.length > 0
        ? { mcpServers: executorLocalMcpServerNames(namedMcpServers) }
        : {}),
      operationKeys,
      profiles: profilesForOperationKeys(operationKeys),
      revision: state.descriptor.revision + 1,
      // Every proposed policy names its folders, including a single one. A
      // pairing that predates the field keeps its unnamed descriptor until a
      // person proposes something — which is this call, and which bumps the
      // revision, so the reviewer sees the names appear rather than the meaning
      // of an already-approved revision changing under them.
      workspaceFolders: executorWorkspaceFolderNames(canonicalWorkspaceFolders),
    },
    ...(namedMcpServers.length > 0 ? { mcpServers: namedMcpServers } : {}),
    workspaceFolders: [...canonicalWorkspaceFolders],
    ...(helper ? { nativeHelperPath: helper } : {}),
  }
  // A cleared set must leave no key behind on the spread state, the same
  // reason the descriptor is rebuilt field by field above.
  if (namedMcpServers.length === 0) delete next.mcpServers
  await saveExecutorState(stateDir, next, state)
  return next
}

export const configureExecutorBrowserSandbox = async (
  stateDir: string,
  state: ExecutorLocalState,
  input: {
    allowedOrigins: string[]
    guestInitrdBuilderPath: string
    guestRuntimeBundlePath: string
    kernelPath: string
    vmHelperPath: string
  },
  host: ExecutorHost = detectExecutorHost(),
): Promise<ExecutorLocalState> => {
  const egress = compileExecutorEgressPolicy({ allowedOrigins: input.allowedOrigins })
  const artifacts = await verifyGuestVmArtifacts(input)
  const { guestInitrdBuilderPath, kernelPath, vmHelperPath, runtime } = artifacts
  if (!runtime.entrypoints.browser) {
    throw new Error('The guest runtime bundle does not declare a browser entrypoint.')
  }
  const browserSandbox: ExecutorBrowserSandboxConfig = {
    allowedOrigins: [...egress.allowedOrigins].sort(),
    guestInitrdBuilderPath,
    guestRuntimeBundlePath: artifacts.guestRuntimeBundlePath,
    kernelPath,
    vmHelperPath,
  }
  const currentNonBrowserOperations = state.descriptor.operationKeys.filter(
    (operationKey) => !BROWSER_OPERATION_KEYS.includes(
      operationKey as typeof BROWSER_OPERATION_KEYS[number],
    ),
  )
  const operationKeys = configuredOperationKeys([...new Set([
    ...currentNonBrowserOperations,
    'sandbox.stop',
    ...BROWSER_OPERATION_KEYS,
  ])], true, Boolean(state.codexSandbox), host, localCommandPolicyOf(state), state.mcpServers?.length ?? 0)
  const next: ExecutorLocalState = {
    ...state,
    browserSandbox,
    descriptor: {
      ...state.descriptor,
      operationKeys,
      profiles: profilesForOperationKeys(operationKeys),
      revision: state.descriptor.revision + 1,
    },
  }
  await saveExecutorState(stateDir, next, state)
  return next
}

/**
 * Stores one local Codex login source after verifying its file and the whole
 * guest runtime. A connect then submits the exact descriptor for normal human
 * review; this configuration alone never bypasses that review.
 */
export const configureExecutorCodexSandbox = async (
  stateDir: string,
  state: ExecutorLocalState,
  input: GuestVmArtifactInput & { codexAuthProfilePath: string },
  host: ExecutorHost = detectExecutorHost(),
): Promise<ExecutorLocalState> => {
  const [artifacts, codexAuthProfilePath] = await Promise.all([
    verifyGuestVmArtifacts(input),
    verifyPrivateCodexAuthProfile(input.codexAuthProfilePath),
  ])
  if (!artifacts.runtime.entrypoints.codex || !artifacts.runtime.entrypoints.tmux) {
    throw new Error('The guest runtime bundle must declare owner-pinned Codex and tmux entrypoints.')
  }
  const codexSandbox: ExecutorCodexSandboxConfig = {
    codexAuthProfilePath,
    guestInitrdBuilderPath: artifacts.guestInitrdBuilderPath,
    guestRuntimeBundlePath: artifacts.guestRuntimeBundlePath,
    kernelPath: artifacts.kernelPath,
    vmHelperPath: artifacts.vmHelperPath,
  }
  const currentNonCodingOperations = state.descriptor.operationKeys.filter(
    (operationKey) => !CODING_OPERATION_KEYS.includes(
      operationKey as typeof CODING_OPERATION_KEYS[number],
    ),
  )
  const operationKeys = configuredOperationKeys([...new Set([
    ...currentNonCodingOperations,
    'workspace.review',
    'sandbox.stop',
    ...CODING_OPERATION_KEYS,
  ])], Boolean(state.browserSandbox), true, host, localCommandPolicyOf(state), state.mcpServers?.length ?? 0)
  const next: ExecutorLocalState = {
    ...state,
    codexSandbox,
    descriptor: {
      ...state.descriptor,
      operationKeys,
      profiles: profilesForOperationKeys(operationKeys),
      revision: state.descriptor.revision + 1,
    },
  }
  await saveExecutorState(stateDir, next, state)
  return next
}
