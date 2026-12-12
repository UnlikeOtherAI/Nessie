import { BrowserControlError } from '@unlikeotherai/kelpie-shared/browser-control'
import { liveTabs, type CdpClient } from '@nessie/browser-cloud'
import type { Prisma } from '@prisma/client'

import { ObservedBrowserReferences } from '../browser-control-actions.js'

// These are disposable DOM observations bound to a live CDP connection, not
// session authority. Reconnect/restart and the five-minute TTL fail closed;
// session ownership and selected-tab authority are checked under the DB lock.
// eslint-disable-next-line no-restricted-syntax
const references = new WeakMap<CdpClient, ObservedBrowserReferences>()
export const invalidateCommonBrowserReferences = (cdp: CdpClient): void => { references.get(cdp)?.clear() }
export const refsFor = (cdp: CdpClient): ObservedBrowserReferences => {
  let refs = references.get(cdp)
  if (!refs) { refs = new ObservedBrowserReferences(); references.set(cdp, refs) }
  return refs
}

/** Legacy numeric targets remain internal; the model receives only current refs. */
export const hasBrowserElement = (args: Record<string, unknown>): boolean =>
  typeof args.ref === 'string' && args.ref.length > 0
  || typeof args.nodeId === 'number' && Number.isInteger(args.nodeId) && args.nodeId >= 0

export const resolveBrowserElement = async (
  tx: Prisma.TransactionClient,
  input: { cdp: CdpClient; sessionId: string; args: Record<string, unknown> },
): Promise<number> => {
  if (input.args.ref === undefined && hasBrowserElement(input.args)) return input.args.nodeId as number
  if (typeof input.args.ref !== 'string') throw new BrowserControlError('INVALID_ARGUMENTS', 'Choose an observed ref.')
  const tab = (await liveTabs(tx, input)).find((candidate) => candidate.selected)
  if (!tab || input.args.tab !== undefined && input.args.tab !== tab.handle) {
    throw new BrowserControlError('TAB_NOT_SELECTED', 'Select your tab with browser_control tabs.select before using its ref.')
  }
  return refsFor(input.cdp).nodeId(tab.handle, input.args.ref)
}
