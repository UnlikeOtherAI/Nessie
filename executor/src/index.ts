#!/usr/bin/env node
import { existingClaudeChannelConfiguration } from './existing-session/setup.js'
import { dirname } from 'node:path'
import { existingSessionsEnabled, setExistingSessionsEnabled } from './existing-session/settings.js'

import { parseCommand } from './cli-arguments.js'
import { claimExecutor, heartbeatExecutor } from './daemon.js'
import { serveExecutor } from './daemon-server.js'
import {
  ExecutorUsageError,
  exitExecutorAfterFault,
  initializeExecutorErrorReporting,
  installExecutorFatalHandlers,
  isExpectedExecutorFault,
} from './error-reporting.js'
import { describeExecutor } from './describe.js'
import { runDistributionCli } from './distribution-cli.js'
import { runMacServiceCli } from './service-macos.js'
import { runServiceRestartCli } from './service-restart-cli.js'
import { runPairingCodeCli } from './pairing-code-cli.js'
import { runLocalSettingsCli } from './local-settings-cli.js'
import { serveDeepTestSourceAdapter } from './deeptest-source-adapter.js'
import { serveDeepTestExecutionAdapter } from './deeptest-execution-adapter.js'
import { serveBrowserCookieImportNativeHost } from './browser-cookie-import-native-host.js'
import { executorApi } from './api-client.js'
import { signExecutorLocalInferenceConsent } from './local-inference-consent.js'
import { connectExecutorLocalInference } from './local-inference-runtime.js'
import { runBuiltinMcpCli } from './builtin-mcp-cli.js'
import { runLocalInferenceCli } from './local-inference-cli.js'
import { readConfigurationInput, type ExecutorConfigurationInput } from './configuration-input.js'
import {
  fetchDirectLocalInferenceConsentDisplay,
  readDirectLocalInferenceConsentRequest,
  serveDirectLocalInference,
} from './direct-local-inference-runtime.js'
import {
  configureExecutorBrowserSandbox,
  configureExecutorCodexSandbox,
  configureExecutorLocalPolicy,
  pairExecutor,
} from './pair.js'
import {
  assertPackagedExecutorRuntime,
  EXECUTOR_PACKAGED_BUNDLE_FILE,
} from './runtime-integrity.js'
import {
  disableExecutorService,
  enableExecutorService,
  executorServiceStatus,
} from './service-linux.js'
import {
  workspaceFoldersFromInput,
  type ExecutorWorkspaceFolder,
} from './workspace-folder-arguments.js'
import {
  loadExecutorDeepTestSourceGrant,
  loadExecutorDeepTestExecutionGrant,
  loadExecutorState,
  loadExecutorStatesFromRoot,
  publishExecutorDeepTestSourceGrant,
  publishExecutorDeepTestExecutionGrant,
  revokeExecutorDeepTestExecutionGrant,
} from './state-store.js'

/**
 * What a person sees when they run the packaged bundle by hand. It names the
 * marker and the supported way in, because the two callers who hit this are a
 * hand-written autostart script and somebody debugging one.
 */
export const UNMARKED_BUNDLE_MESSAGE =
  `${EXECUTOR_PACKAGED_BUNDLE_FILE} ran no command: it is the packaged executor CLI and `
  + 'must be started by its package, which sets NESSIE_EXECUTOR_PACKAGED_CLI=1. '
  + 'Start the executor through its installed service, menu bar app or tray; to run this '
  + 'bundle directly, set that variable first.'

const readPairingChallenge = async (): Promise<string> => {
  const chunks: Buffer[] = []
  let byteLength = 0
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    byteLength += bytes.byteLength
    if (byteLength > 8_192) throw new ExecutorUsageError('Pairing challenge is too large.')
    chunks.push(bytes)
  }
  const challenge = Buffer.concat(chunks).toString('utf8').trim()
  if (!challenge) throw new ExecutorUsageError('Pairing challenge is required on standard input.')
  return challenge
}

const readPairingInput = async (): Promise<{
  challenge: string
  workspaceFolders: ExecutorWorkspaceFolder[]
}> => {
  const chunks: Buffer[] = []
  let byteLength = 0
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    byteLength += bytes.byteLength
    if (byteLength > 12_288) throw new ExecutorUsageError('Pairing input is too large.')
    chunks.push(bytes)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ExecutorUsageError('Pairing input on standard input is malformed.')
  }
  if (
    !parsed
    || typeof parsed !== 'object'
    || Array.isArray(parsed)
    || typeof (parsed as { challenge?: unknown }).challenge !== 'string'
    || !(parsed as { challenge: string }).challenge
  ) {
    throw new ExecutorUsageError('Pairing input on standard input is malformed.')
  }
  return {
    challenge: (parsed as { challenge: string }).challenge,
    workspaceFolders: workspaceFoldersFromInput(parsed, 'Pairing input on standard input'),
  }
}

export { parseCommand } from './cli-arguments.js'

export const run = async (args: string[]): Promise<void> => {
  if (runDistributionCli(args) || await runMacServiceCli(args)) return
  if (await runServiceRestartCli(args)) return
  if (await runBuiltinMcpCli(args)) return
  if (await runLocalInferenceCli(args)) return
  if (await runPairingCodeCli(args)) return
  if (await runLocalSettingsCli(args)) return
  const command = parseCommand(args)
  if (command.kind === 'pair') {
    const input = command.pairingInputFromStandardInput
      ? await readPairingInput()
      : {
        challenge: command.challenge ?? await readPairingChallenge(),
        workspaceFolders: command.workspaceFolders!,
      }
    const paired = await pairExecutor({
      ...command,
      ...input,
    })
    process.stdout.write(
      `Pairing request submitted. Confirm fingerprint ${paired.fingerprint} in Nessie, then run connect.\n`,
    )
    return
  }
  if (command.kind === 'enable') {
    await enableExecutorService(command)
    return
  }
  if (command.kind === 'disable') {
    await disableExecutorService(command)
    return
  }
  if (command.kind === 'status') {
    await executorServiceStatus(command)
    return
  }
  if (command.kind === 'native-browser-cookie-import') {
    await serveBrowserCookieImportNativeHost({
      callerOrigin: command.callerOrigin,
      expectedExtensionOrigin: command.expectedExtensionOrigin,
      requireDevelopmentLocalApi: command.requireDevelopmentLocalApi,
      states: await loadExecutorStatesFromRoot(command.stateRoot),
    })
    return
  }
  if (command.kind === 'publish-deeptest-source-grant') {
    const grantPath = await publishExecutorDeepTestSourceGrant(command.stateDir)
    process.stdout.write(`${grantPath}\n`)
    return
  }
  if (command.kind === 'publish-deeptest-execution-grant') {
    process.stdout.write(`${await publishExecutorDeepTestExecutionGrant(command.stateDir, { activeTesting: true })}\n`)
    return
  }
  if (command.kind === 'revoke-deeptest-execution-grant') {
    await revokeExecutorDeepTestExecutionGrant(command.stateDir)
    return
  }
  if (command.kind === 'deeptest-source') {
    await assertPackagedExecutorRuntime()
    const grant = await loadExecutorDeepTestSourceGrant(command.sourceGrantFile)
    await serveDeepTestSourceAdapter(
      grant,
      process.stdin,
      process.stdout,
      () => loadExecutorDeepTestSourceGrant(command.sourceGrantFile),
    )
    return
  }
  if (command.kind === 'deeptest-execution') {
    await assertPackagedExecutorRuntime()
    const grant = await loadExecutorDeepTestExecutionGrant(command.executionGrantFile)
    await serveDeepTestExecutionAdapter(
      dirname(command.executionGrantFile),
      grant,
      process.stdin,
      process.stdout,
      () => loadExecutorDeepTestExecutionGrant(command.executionGrantFile),
    )
    return
  }
  if (command.kind === 'serve-direct-local-inference') {
    await assertPackagedExecutorRuntime()
    await serveDirectLocalInference()
    return
  }
  if (command.kind === 'local-inference-consent-display') {
    await assertPackagedExecutorRuntime()
    process.stdout.write(`${JSON.stringify(await fetchDirectLocalInferenceConsentDisplay(
      await readDirectLocalInferenceConsentRequest(),
    ))}\n`)
    return
  }
  const state = await loadExecutorState(command.stateDir)
  if (command.kind === 'configure') {
    const input: Partial<ExecutorConfigurationInput> = command.configurationInputFromStandardInput
      ? await readConfigurationInput()
      : {
        commandAllowlist: command.commandAllowlist,
        mcpServers: command.mcpServers,
        operationKeys: command.operationKeys!,
        workspaceFolders: command.workspaceFolders,
      }
    const updated = await configureExecutorLocalPolicy(
      command.stateDir,
      state,
      input.operationKeys!,
      command.nativeHelperPath,
      undefined,
      input.workspaceFolders,
      input.commandAllowlist,
      input.mcpServers,
      'codingSessions' in input ? { requested: input.codingSessions } : {},
      input.commandPolicy,
    )
    if (input.existingCodingSessionsEnabled !== undefined) {
      await setExistingSessionsEnabled(command.stateDir, input.existingCodingSessionsEnabled)
    }
    process.stdout.write(
      `Local policy proposal saved as revision ${updated.descriptor.revision}. `
      + 'Restart the local daemon to apply policy changes. The existing-session switch takes effect immediately.\n',
    )
    return
  }
  if (command.kind === 'configure-browser') {
    const updated = await configureExecutorBrowserSandbox(command.stateDir, state, command)
    process.stdout.write(
      `Browser sandbox proposal saved as revision ${updated.descriptor.revision}. `
      + 'Run connect (or restart serve), then have a person review it in Nessie.\n',
    )
    return
  }
  if (command.kind === 'configure-codex') {
    const updated = await configureExecutorCodexSandbox(command.stateDir, state, command)
    process.stdout.write(
      `Codex session policy saved as revision ${updated.descriptor.revision}. Run connect (or restart serve), then have a person review it in Nessie.\n`,
    )
    return
  }
  if (command.kind === 'describe') {
    process.stdout.write(`${JSON.stringify({ ...describeExecutor(state),
      existingCodingSessionsEnabled: await existingSessionsEnabled(command.stateDir),
      existingClaudeChannelConfiguration: existingClaudeChannelConfiguration(state, command.stateDir) }, undefined, 2)}\n`)
    return
  }
  if (command.kind === 'connect') {
    const live = await claimExecutor(command.stateDir, state)
    await connectExecutorLocalInference(command.stateDir, live)
    process.stdout.write('Executor and local inference daemon connections established.\n')
    return
  }
  if (command.kind === 'local-inference-confirm') {
    if (!state.localInference) {
      throw new ExecutorUsageError('Connect the executor before confirming local inference consent.')
    }
    const signature = signExecutorLocalInferenceConsent({
      bindingId: command.bindingId,
      challengeId: command.challengeId,
      hostId: state.localInference.hostId,
      machinePrivateKey: state.machinePrivateKey,
    })
    await executorApi.confirmLocalInference(state.apiBaseUrl, state.localInference.hostId, {
      challengeId: command.challengeId,
      signature,
    })
    process.stdout.write('Local inference consent confirmed. Save the Agent Designer change to activate it.\n')
    return
  }
  if (command.kind === 'heartbeat') {
    await heartbeatExecutor(state)
    process.stdout.write('Executor heartbeat accepted.\n')
    return
  }
  // A packaged daemon proves its release integrity before it serves anything;
  // outside a package this is a no-op (see runtime-integrity.ts).
  await assertPackagedExecutorRuntime()
  await serveExecutor(command.stateDir, state, {
    ...(command.parentLivenessFromStandardInput ? { parentLiveness: process.stdin } : {}),
  })
}

/**
 * Whether this process was started to *be* the CLI, as opposed to importing it.
 *
 * The source entry is `index.js`/`index.ts`. The packaged bundle is
 * `nessie-executor.cjs`, which neither name matches, so the package marks
 * itself with `NESSIE_EXECUTOR_PACKAGED_CLI` â€” the same marker
 * `spawnPackagedStateSecurityHelper` requires before it will run the native
 * helper, because it asserts "this process is the installed package", not
 * merely "this process is an entry point". It is therefore never something
 * this file may set on its own behalf.
 */
export const executorCliEntry = (
  invokedPath: string | undefined,
  packagedMarker: string | undefined,
): 'run' | 'unmarked-bundle' | 'imported' => {
  if (invokedPath?.endsWith('index.js') || invokedPath?.endsWith('index.ts')) return 'run'
  if (packagedMarker === '1') return 'run'
  // Being named as argv[1] means a person or a script asked this file to do
  // something. Without the marker it cannot, and exiting 0 in silence â€” the
  // old behaviour â€” is indistinguishable from a daemon that started and
  // detached. An autostart script built that way leaves a machine with no
  // executor and no evidence of why.
  if (invokedPath?.endsWith(EXECUTOR_PACKAGED_BUNDLE_FILE)) return 'unmarked-bundle'
  return 'imported'
}

const entry = executorCliEntry(process.argv[1], process.env.NESSIE_EXECUTOR_PACKAGED_CLI)
if (entry === 'run') {
  installExecutorFatalHandlers()
  initializeExecutorErrorReporting()
  void run(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    if (isExpectedExecutorFault(error)) process.exitCode = 1
    else exitExecutorAfterFault('cli_failure', error)
  })
} else if (entry === 'unmarked-bundle') {
  process.stderr.write(`${UNMARKED_BUNDLE_MESSAGE}\n`)
  process.exitCode = 1
}
