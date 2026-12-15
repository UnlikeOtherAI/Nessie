import type { Prisma } from '@prisma/client'
import {
  attachOwnedPage,
  connectCdp,
  loadSessionCapability,
  pressBrowserKey,
  selectOwnedTarget,
  type CdpClient,
} from '@nessie/browser-cloud'

import type { HumanBrowserInput } from '../contracts/browser-cloud.js'
import type { RouteDeps } from './types.js'

const LIVE_SESSION_TIMEOUT_MS = 10_000

/**
 * Attaches to an owner's tab through its browser's sealed capability for one
 * API operation — never to another owner's page of a shared browser.
 *
 * No connect or provider URL crosses this boundary. The capability is read
 * only inside the API and the CDP socket closes even if a timeout wins.
 */
export const withLiveBrowserSession = async <T>(
  prisma: RouteDeps['prisma'],
  input: { encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput; sessionId: string },
  drive: (cdp: CdpClient) => Promise<T>,
): Promise<T | null> => {
  let abandoned = false
  let cdp: CdpClient | null = null
  let timeoutHandle: NodeJS.Timeout | null = null
  const closeWhenIdle = (): void => {
    cdp?.close()
    cdp = null
  }
  try {
    const capability = await loadSessionCapability(prisma, {
      encryptionSecret: input.encryptionSecret,
      sessionId: input.sessionId,
    })
    if (!capability) return null
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => reject(new Error('timed out')), LIVE_SESSION_TIMEOUT_MS)
      timeoutHandle.unref?.()
    })
    return await Promise.race([
      (async () => {
        const client = await connectCdp(capability.connectUrl)
        if (abandoned) {
          client.close()
          throw new Error('abandoned')
        }
        cdp = client
        await attachOwnedPage(prisma, { cdp: client, sessionId: input.sessionId })
        if (abandoned) throw new Error('abandoned')
        return drive(client)
      })().finally(closeWhenIdle),
      timeout,
    ])
  } catch {
    return null
  } finally {
    abandoned = true
    if (timeoutHandle) clearTimeout(timeoutHandle)
    closeWhenIdle()
  }
}

export const captureLiveBrowserScreenshot = async (
  prisma: RouteDeps['prisma'],
  input: { encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput; sessionId: string },
): Promise<string | null> => withLiveBrowserSession(prisma, input, async (cdp) => {
  const screenshot = await cdp.call('Page.captureScreenshot', {
    format: 'png',
    optimizeForSpeed: true,
  })
  return typeof screenshot.data === 'string' ? `data:image/png;base64,${screenshot.data}` : null
})

/**
 * Dispatches a validated person gesture to the owner's attached tab. Values
 * are never stored or logged. Switching tabs reaches only the owner's own
 * tabs: another owner's tab of a shared browser is refused as missing.
 */
export const dispatchHumanBrowserInput = async (
  cdp: CdpClient,
  input: HumanBrowserInput,
  owner?: { prisma: RouteDeps['prisma'] | Prisma.TransactionClient; sessionId: string },
): Promise<void> => {
  switch (input.type) {
    case 'navigate':
      await cdp.call('Page.navigate', { url: input.url })
      return
    case 'reload':
      await cdp.call('Page.reload')
      return
    case 'switch_tab':
      if (!owner || !(await selectOwnedTarget(owner.prisma, {
        cdp, sessionId: owner.sessionId, targetId: input.targetId,
      }))) {
        throw new Error('That browser tab is no longer open.')
      }
      return
    case 'back':
    case 'forward': {
      const history = await cdp.call('Page.getNavigationHistory')
      const currentIndex = history.currentIndex
      const entries = history.entries
      if (!Array.isArray(entries) || typeof currentIndex !== 'number') return
      const nextIndex = input.type === 'back' ? currentIndex - 1 : currentIndex + 1
      const entry = entries[nextIndex] as Record<string, unknown> | undefined
      if (typeof entry?.id !== 'number') return
      await cdp.call('Page.navigateToHistoryEntry', { entryId: entry.id })
      return
    }
    case 'click':
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mousePressed', x: input.x, y: input.y, button: 'left', clickCount: 1,
      })
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: input.x, y: input.y, button: 'left', clickCount: 1,
      })
      return
    case 'scroll':
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: input.x, y: input.y, deltaX: input.deltaX, deltaY: input.deltaY,
      })
      return
    case 'text':
      await cdp.call('Input.insertText', { text: input.text })
      return
    case 'key':
      await pressBrowserKey(cdp, input.key)
      return
  }
}
