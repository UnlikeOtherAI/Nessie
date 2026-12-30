import { randomBytes } from 'node:crypto'

import {
  BrowserControlError,
  BrowserControlRequestSchema,
  browserSnapshot,
  type BrowserControlRequest,
  type BrowserSnapshot,
} from '@unlikeotherai/kelpie-shared/browser-control'
import { ExecutorBrowserActArgumentsSchema, type ExecutorBrowserActArguments } from '@nessie/schemas'

/** Interpret only structural protocol fields; page text never decides authority. */
export const commonBrowserRequest = (args: Record<string, unknown>): BrowserControlRequest | null => {
  const parsed = BrowserControlRequestSchema.safeParse(args.request)
  return parsed.success ? parsed.data : null
}

/** Only known observations can skip action review. Unrecognised requests fail closed. */
export const commonBrowserWriteOperation = (args: Record<string, unknown>): 'browser.open' | 'browser.act' | null => {
  const request = commonBrowserRequest(args)
  if (request && ['capabilities', 'documentation', 'tabs.list', 'tab.snapshot', 'tab.screenshot']
    .includes(request.method)) return null
  return request?.method === 'tabs.new' ? 'browser.open' : 'browser.act'
}

export const commonBrowserWrites = (args: Record<string, unknown>): boolean =>
  commonBrowserWriteOperation(args) !== null

/** Shared operations retain the executor's closed grammar and bounds. */
export const commonBrowserAction = (
  request: BrowserControlRequest,
  nodeId = 0,
): ExecutorBrowserActArguments | null => {
  let candidate: Record<string, unknown>
  switch (request.method) {
    case 'tabs.new':
      if (!request.params.url) return null
      candidate = { action: 'navigate', url: request.params.url }
      break
    case 'tab.goto': candidate = { action: 'navigate', url: request.params.url }; break
    case 'tab.click': candidate = { action: 'click', nodeId }; break
    case 'tab.type': candidate = { action: 'type', nodeId, text: request.params.text }; break
    case 'page.press': candidate = { action: 'press', key: request.params.key }; break
    case 'page.scroll':
      if (request.params.deltaX !== 0) {
        throw new BrowserControlError('UNSUPPORTED', 'This browser supports vertical scrolling only.')
      }
      candidate = { action: 'scroll', deltaY: request.params.deltaY }
      break
    default: return null
  }
  const parsed = ExecutorBrowserActArgumentsSchema.safeParse(candidate)
  if (!parsed.success) {
    throw new BrowserControlError('INVALID_ARGUMENTS', 'The action exceeds this browser’s closed action grammar or bounds.')
  }
  return parsed.data
}

/** Ref handles are tab- and snapshot-scoped; values never enter the common snapshot. */
export class ObservedBrowserReferences {
  private readonly tabs = new Map<string, { expiresAt: number; nodes: Map<string, number> }>()

  snapshot(
    tabId: string,
    observation: {
      snapshotVersion?: number; url: string; title: string
      nodes: Array<{ nodeId: number; role: string; name: string; snapshotExcluded?: boolean; snapshotName?: string }>
      truncated?: boolean
    },
    limits: { maxElements?: number; maxChars?: number },
  ): BrowserSnapshot {
    if (observation.snapshotVersion !== 1) {
      this.invalidate(tabId)
      throw new BrowserControlError('GUEST_UPGRADE_REQUIRED', 'This guest cannot provide a value-free snapshot. Rebuild and update the guest bundle, reconfigure it, then reconnect the executor.')
    }
    const nodes = observation.nodes.filter((node) => !node.snapshotExcluded)
    const prefix = randomBytes(8).toString('hex')
    const source = nodes.map((node, index) => ({
      ref: `${prefix}_${index + 1}`, role: node.role, name: node.snapshotName ?? node.name,
    }))
    // Keep the response below the model's JSON result cap, including both text and elements.
    const snapshot = browserSnapshot({ ...observation, elements: source }, {
      maxElements: Math.min(limits.maxElements ?? 200, 200), maxChars: Math.min(limits.maxChars ?? 8_000, 8_000),
    })
    this.tabs.set(tabId, { expiresAt: Date.now() + 5 * 60_000,
      nodes: new Map((snapshot.elements ?? []).map((element, index) =>
        [element.ref, nodes[index]!.nodeId])),
    })
    return snapshot
  }

  nodeId(tabId: string, ref: string): number {
    const snapshot = this.tabs.get(tabId)
    if (snapshot && snapshot.expiresAt <= Date.now()) this.tabs.delete(tabId)
    const node = this.tabs.get(tabId)?.nodes.get(ref)
    if (node === undefined) {
      throw new BrowserControlError('STALE_REF', 'Choose a ref from a fresh snapshot of this tab.')
    }
    return node
  }

  invalidate(tabId: string): void { this.tabs.delete(tabId) }
  clear(): void { this.tabs.clear() }
}
