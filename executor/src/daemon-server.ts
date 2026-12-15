import { executorFaultHandler, reportExecutorFault } from './error-reporting.js'
import type { Readable } from 'node:stream'
import { enableLocalSessionBridge } from './local-session-bridge.js'
import { withBridgeOnRuntime, type ExecutorRuntime } from './coding-sessions-policy.js'

import { executorApi } from './api-client.js'
import { createExecutorBrowserSessionManager } from './browser-session-manager.js'
import { createExecutorCodingSessionManager } from './coding-session-manager.js'
import { createCodingSessionsDaemon, withDaemonSupervisor } from './coding-sessions-daemon.js'
import { localCommandPolicyOf } from './command-policy.js'
import { createExecutorCommandSessionManager } from './command-session-manager.js'
import {
  claimExecutor,
  createNonOverlappingExecutorTask,
  heartbeatExecutor,
  pollAndExecuteCommand,
  settleExecutorCleanup,
  waitForExecutorDaemonShutdown,
} from './daemon.js'
import {
  commandPollFailureStopsSessions,
  createExecutorCommandAttachmentStore,
  sweepExecutorCommandAttachments,
} from './command-attachments.js'
import { createExecutorCommandRecoveryStore } from './command-recovery.js'
import { acquireExecutorDaemonLease } from './daemon-lease.js'
import { stopKelpieDescribes } from './kelpie-detect.js'
import { createLocalMcpReporter } from './local-mcp-report.js'
import { startExecutorLocalInferenceSupervisor } from './local-inference-supervisor.js'
import { createExecutorMcpSessionManager } from './mcp-session-manager.js'
import type { ExecutorLocalState } from './state-store.js'
import { createSessionViewRelay } from './session-view-relay.js'

// A shutdown that opted in to closing coding sessions gets this long to ask the bridge.
const CODING_SESSION_SHUTDOWN_BUDGET_MS = 5_000

const reportBridgeCleanup = executorFaultHandler('daemon', 'coding_bridge_cleanup_failed')

const withinShutdownBudget = (work: Promise<void>): Promise<void> => Promise.race([
  work.catch(reportBridgeCleanup),
  new Promise<void>((settle) => { setTimeout(settle, CODING_SESSION_SHUTDOWN_BUDGET_MS).unref() }),
])

/** Runs the paired executor and its sibling local Ollama host under one lease. */
export const serveExecutor = async (
  stateDir: string,
  state: ExecutorLocalState,
  options: { parentLiveness?: Readable; runtime?: ExecutorRuntime } = {},
): Promise<void> => {
  const daemonLease = await acquireExecutorDaemonLease(stateDir)
  try {
    let live = await claimExecutor(stateDir, await enableLocalSessionBridge(stateDir, state, options.runtime))
    const localInference = await startExecutorLocalInferenceSupervisor(stateDir, live)
    live = localInference.state
    const browserSessions = createExecutorBrowserSessionManager(stateDir, live)
    const commandSessions = createExecutorCommandSessionManager(stateDir, live)
    const codingSessions = createExecutorCodingSessionManager(stateDir, live)
    const namedMcpServers = withDaemonSupervisor(withBridgeOnRuntime(live.mcpServers ?? [], options.runtime))
    const mcpSessions = createExecutorMcpSessionManager(namedMcpServers, live.descriptor.limits)
    // Coding sessions outlive runs and daemon restarts, so the daemon ends
    // them itself wherever it ends its other sessions.
    const codingBridge = createCodingSessionsDaemon({
      executorId: live.executorId,
      commandRules: localCommandPolicyOf(live),
      facts: live.descriptor.codingSessions,
      servers: namedMcpServers,
      sessions: mcpSessions,
    })
    const localMcp = createLocalMcpReporter(namedMcpServers, mcpSessions, { codingSessions: codingBridge.report })
    const relayScreens = createSessionViewRelay(codingBridge)
    const screenPoll = createNonOverlappingExecutorTask(
      () => relayScreens(live).catch(executorFaultHandler('daemon', 'screen_relay_failed')),
    )
    void localMcp.refresh().catch(() => undefined)
    let shuttingDown = false
    // One store for the daemon's whole life. Building it per poll re-secured
    // the runtime directory every second, which on Windows is two native-helper
    // process spawns a second and nothing at all on POSIX.
    const recoveryStore = createExecutorCommandRecoveryStore(stateDir)
    const attachmentStore = createExecutorCommandAttachmentStore(stateDir)
    // Before the first poll, so no folder a new command writes can be swept.
    await sweepExecutorCommandAttachments(recoveryStore, attachmentStore).catch((error: unknown) => {
      reportExecutorFault('daemon', 'attachment_sweep_failed', error)
      console.error('[nessie-executor] attachment sweep failed:', error instanceof Error ? error.message : String(error))
    })
    const commandPoll = createNonOverlappingExecutorTask(() => pollAndExecuteCommand(
      stateDir, live, browserSessions, commandSessions, codingSessions, mcpSessions, recoveryStore, codingBridge,
      attachmentStore,
    ).catch(async (error) => {
      // An image upload the next poll makes again says nothing about the
      // connection or the other sessions; stopping them for it ended a
      // person's browser and coding sessions over one slow answer from Nessie.
      if (commandPollFailureStopsSessions(error)) {
        reportExecutorFault('daemon', 'poll_failed', error)
        await settleExecutorCleanup([browserSessions.stopAll(), commandSessions.stopAll(), codingSessions.stopAll()])
        // Host coding sessions outlive a failed poll; only a definitive or lasting failure closes them.
        await codingBridge.connectionFailed('command_poll_failed', error).catch(reportBridgeCleanup)
      }
      console.error('[nessie-executor] command poll failed:', error instanceof Error ? error.message : String(error))
    }))
    const heartbeat = createNonOverlappingExecutorTask(async () => {
      try {
        // Closing never delays the next heartbeat: it runs beside it, serialised on its own,
        // and every heartbeat retries whatever an earlier one could not carry out.
        const close = await heartbeatExecutor(live, localMcp.current(), codingBridge.connectionHealthy)
        void codingBridge.close(close).catch(reportBridgeCleanup)
      } catch (error) {
        reportExecutorFault('daemon', 'heartbeat_failed', error)
        await settleExecutorCleanup([browserSessions.stopAll(), commandSessions.stopAll(), codingSessions.stopAll()])
        await codingBridge.connectionFailed('heartbeat_failed', error).catch(reportBridgeCleanup)
        if (!shuttingDown) {
          try {
            live = await claimExecutor(stateDir, live)
            live = await localInference.supervisor.reconnect(live)
          } catch (claimError) {
            await codingBridge.connectionFailed('claim_failed', claimError).catch(reportBridgeCleanup)
            console.error('[nessie-executor] reconnect failed:', claimError instanceof Error ? claimError.message : String(claimError))
          }
        }
        console.error('[nessie-executor] heartbeat failed:', error instanceof Error ? error.message : String(error))
        return
      }
      try {
        await localInference.supervisor.heartbeat()
      } catch (error) {
        reportExecutorFault('local_inference', 'heartbeat_failed', error)
        console.error('[nessie-executor] local inference heartbeat failed:', error instanceof Error ? error.message : String(error))
      }
    })
    const localInferencePoll = createNonOverlappingExecutorTask(async () => {
      try {
        await localInference.supervisor.poll()
      } catch (error) {
        reportExecutorFault('local_inference', 'poll_failed', error)
        console.error('[nessie-executor] local inference poll failed:', error instanceof Error ? error.message : String(error))
      }
    })
    const commandInterval = setInterval(() => {
      void commandPoll.run().catch(executorFaultHandler('daemon', 'poll_cleanup_failed'))
      void localInferencePoll.run()
      void screenPoll.run()
    }, 1_000)
    const runHeartbeat = () => heartbeat.run().catch(executorFaultHandler('daemon', 'heartbeat_cleanup_failed'))
    const interval = setInterval(() => { void runHeartbeat() }, 20_000)
    void runHeartbeat()
    try {
      await waitForExecutorDaemonShutdown(options.parentLiveness)
    } finally {
      shuttingDown = true
      localMcp.stop()
      clearInterval(interval)
      clearInterval(commandInterval)
      executorApi.cancelPending()
      await localInference.supervisor.stop().catch(executorFaultHandler('daemon', 'inference_cleanup_failed'))
      await Promise.allSettled([
        ...(commandPoll.current() ? [commandPoll.current()] : []),
        ...(heartbeat.current() ? [heartbeat.current()] : []),
        ...(localInferencePoll.current() ? [localInferencePoll.current()] : []),
        ...(screenPoll.current() ? [screenPoll.current()] : []),
      ])
      await settleExecutorCleanup([
        browserSessions.stopAll(), commandSessions.stopAll(), codingSessions.stopAll(),
        // Describe leads its own process group, which a supervisor's stop of the daemon's group misses.
        stopKelpieDescribes(),
        // The bridge answers through the MCP session, so it closes before that session stops.
        withinShutdownBudget(codingBridge.shutdown()).then(() => mcpSessions.stopAll()),
      ])
    }
  } finally {
    await daemonLease.release()
  }
}
