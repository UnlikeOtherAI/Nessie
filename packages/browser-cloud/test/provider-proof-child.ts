import { connectCdp, type TargetAwareCdpClient } from '../src/cdp-client.js'

/**
 * A second CDP connection in a process of its own, for the opt-in Browserbase
 * provider cases in `shared-engine-provider.live.test.ts`. It drives one tab
 * of a session the parent process also holds, the way a second worker or the
 * API's canvas would. Not a test file: the parent forks it over IPC.
 *
 * It never prints, and it reports only outcomes — never a connect URL, a
 * cookie or a provider identifier.
 */

type Command =
  | { type: 'connect'; connectUrl: string }
  | { type: 'drive'; html: string }
  | { type: 'evaluate'; expression: string }
  | { type: 'close' }

let cdp: TargetAwareCdpClient | null = null
let pageSession: string | null = null

const reply = (message: Record<string, unknown>): void => {
  process.send?.(message)
}

const evaluate = async (expression: string): Promise<string> => {
  if (!cdp || !pageSession) throw new Error('not driving a tab')
  const response = await cdp.call(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
    { sessionId: pageSession },
  )
  const value = (response.result as Record<string, unknown> | undefined)?.value
  return typeof value === 'string' ? value : ''
}

const handle = async (command: Command): Promise<void> => {
  switch (command.type) {
    case 'connect':
      cdp = await connectCdp(command.connectUrl, { callTimeoutMs: 20_000 })
      reply({ type: 'connected' })
      return
    case 'drive': {
      if (!cdp) throw new Error('not connected')
      const created = await cdp.call('Target.createTarget', { url: 'about:blank' }, { sessionId: null })
      const targetId = created.targetId
      if (typeof targetId !== 'string') throw new Error('no target')
      pageSession = await cdp.attachToTarget(targetId)
      await cdp.call('Runtime.enable', {}, { sessionId: pageSession })
      await cdp.call('Page.navigate', { url: `data:text/html,${encodeURIComponent(command.html)}` }, {
        sessionId: pageSession,
      })
      reply({ type: 'driving', targetId })
      return
    }
    case 'evaluate':
      reply({ type: 'value', value: await evaluate(command.expression) })
      return
    case 'close':
      cdp?.close()
      cdp = null
      reply({ type: 'closed' })
      process.exit(0)
  }
}

process.on('message', (message: Command) => {
  handle(message).catch((error: unknown) => {
    // A name only: messages from the socket layer can carry addresses.
    reply({ type: 'error', name: error instanceof Error ? error.name : 'Error' })
  })
})
process.on('disconnect', () => {
  cdp?.close()
  process.exit(0)
})
