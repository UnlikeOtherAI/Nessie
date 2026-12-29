import { isDesktopApp } from '../../src/lib/desktop'

/** The manual sample and the Playwright journey share a browser-only shell.
 * Do not attach this fixture to a real desktop bridge. */
export const installCompanionSample = (executorId: string) => {
  if (isDesktopApp()) throw new Error('Open the companion fixture in a browser.')
  const scene = new URLSearchParams(location.search).get('scene')
  if (scene !== 'running' && scene !== 'recovery') return

  const actions: { command: string; executorId: unknown }[] = []
  const state = { actions, reads: 0 }
  let stopReads = 0
  let stopping = false
  const callbacks = new Map<number, unknown>()
  let callbackId = 0
  Object.assign(window, {
    __companionFixture: state,
    __nessieDesktopPlatform: 'windows',
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => undefined },
    __TAURI_INTERNALS__: {
      invoke: async (command: string, payload?: Record<string, unknown>) => {
        if (command === 'executor_companion_status') {
          state.reads++
          if (stopping) stopReads++
          if (scene === 'recovery' && (state.reads === 1 || stopReads === 2)) {
            throw new Error('Status unavailable on this device.')
          }
          return {
            availability: 'available',
            executors: [{
              daemonStatus: stopReads >= 3 ? 'stopped' : stopping ? 'stopping' : 'running',
              executorId,
              operationKeys: ['file.list', 'file.read', 'file.write', 'workspace.review', 'sandbox.stop'],
              workspaceConfigured: true,
              workspaceLabel: 'Nessie',
            }],
            platform: 'windows',
            reason: 'This Windows fixture simulates the local companion.',
          }
        }
        if (command.startsWith('executor_companion_')) {
          actions.push({ command, executorId: payload?.executorId })
          if (scene === 'recovery' && command === 'executor_companion_stop' && payload?.executorId === executorId) {
            stopping = true
            throw new Error('Still stopping this computer.')
          }
          throw new Error('This action is unavailable in the sample.')
        }
        if (command === 'plugin:window|is_maximized' || command === 'plugin:window|is_fullscreen') return false
        if (command === 'plugin:event|listen') return 1
        return null
      },
      metadata: {
        currentWebview: { label: 'main', windowLabel: 'main' },
        currentWindow: { label: 'main' },
      },
      transformCallback: (callback: unknown) => {
        callbackId++
        callbacks.set(callbackId, callback)
        return callbackId
      },
      unregisterCallback: (id: number) => callbacks.delete(id),
    },
  })
}
