import type { CdpClient } from './cdp-client.js'

export const DRAFTS_ONLY_BLOCKED_SITES = [
  'xero.com', 'quickbooks.intuit.com', 'freeagent.com', 'sage.com',
  'paypal.com', 'wise.com', 'revolut.com', 'hsbc.co.uk', 'barclays.co.uk',
  'lloydsbank.com', 'natwest.com', 'santander.co.uk', 'chase.com',
  'hmrc.gov.uk', 'tax.service.gov.uk', 'irs.gov',
] as const
const PAYMENT_HOSTS = ['api.stripe.com', 'checkout.stripe.com', 'api.paypal.com', 'api.braintreegateway.com']
const COMMIT_PATH =
  /(?:^|\/)(?:checkout|place-order|place_order|submit-order|submit_order|payment|payments|pay)(?:\/|$)/i
const beneath = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`)

/** Only structural URL facts; action meaning belongs to the independent model. */
export const draftsOnlyRequestRefusal = (
  address: string,
  document: boolean,
  addedBlockedSites: readonly string[] = [],
): 'blocked_site' | 'payment_page' | null => {
  let url: URL
  try { url = new URL(address) } catch { return 'blocked_site' }
  if (document && (url.protocol !== 'https:'
    || [...DRAFTS_ONLY_BLOCKED_SITES, ...addedBlockedSites].some((site) => beneath(url.hostname, site)))) {
    return 'blocked_site'
  }
  let path: string
  try { path = decodeURIComponent(url.pathname) } catch { return 'payment_page' }
  return PAYMENT_HOSTS.some((host) => beneath(url.hostname, host)) || COMMIT_PATH.test(path)
    ? 'payment_page' : null
}

export type RequestFenceClient = CdpClient & {
  attachToTarget: (targetId: string) => Promise<string>
  onProtocolEvent: (listener: (event: {
    method: string; params: Record<string, unknown>; sessionId: string | null
  }) => void) => () => void
}

/** Install outside the model's page channel. Fail closed if installation fails. */
export const installRequestFence = async (
  cdp: RequestFenceClient,
  input: {
    humanControls: () => Promise<boolean>
    addedBlockedSites?: () => Promise<readonly string[]>
    denied: (reason: 'blocked_site' | 'payment_page', host: string) => Promise<void>
  },
): Promise<void> => {
  const targetId = cdp.pageTargetId?.()
  if (!targetId) throw new Error('No owned target to fence')
  // A dedicated attachment survives the page channel switching tabs.
  const pageSessionId = await cdp.attachToTarget(targetId)
  if (!pageSessionId) throw new Error('No page to fence')
  const installed = new Set<string>()
  const install = async (sessionId: string): Promise<void> => {
    if (installed.has(sessionId)) return
    await cdp.call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, { sessionId })
    installed.add(sessionId)
    await cdp.call('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    }, { sessionId })
  }
  cdp.onProtocolEvent((event) => {
    if (event.method === 'Target.attachedToTarget'
      && (event.sessionId === null || installed.has(event.sessionId))) {
      const child = event.params.sessionId
      if (typeof child === 'string') {
        void install(child).then(() => cdp.call('Runtime.runIfWaitingForDebugger', {}, { sessionId: child }))
          .catch(async () => {
            const info = event.params.targetInfo as { targetId?: unknown } | undefined
            if (typeof info?.targetId === 'string') {
              await cdp.call('Target.closeTarget', { targetId: info.targetId }, { sessionId: null })
                .catch(() => undefined)
            }
          })
      }
      return
    }
    if (event.method !== 'Fetch.requestPaused' || !event.sessionId || !installed.has(event.sessionId)) return
    const sessionId = event.sessionId
    const requestId = event.params.requestId
    const request = event.params.request as { url?: unknown } | undefined
    if (typeof requestId !== 'string' || typeof request?.url !== 'string') {
      void cdp.call('Target.closeTarget', { targetId }, { sessionId: null }).catch(() => undefined)
      return
    }
    const address = request.url
    void (async () => {
      const reason = await input.humanControls() ? null
        : draftsOnlyRequestRefusal(
          address, event.params.resourceType === 'Document', await input.addedBlockedSites?.() ?? [],
        )
      await cdp.call(reason ? 'Fetch.failRequest' : 'Fetch.continueRequest', {
        requestId, ...(reason ? { errorReason: 'BlockedByClient' } : {}),
      }, { sessionId })
      if (reason) await input.denied(reason, new URL(address).hostname)
    })().catch(async () => {
      // Disconnecting Fetch would release the paused request. Reject it and
      // close the owned target instead, so a policy-store outage cannot pay.
      await cdp.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, { sessionId })
        .catch(() => undefined)
      await cdp.call('Target.closeTarget', { targetId }, { sessionId: null }).catch(() => undefined)
    })
  })
  await install(pageSessionId)
  // The connect URL belongs to this session's provider browser. Browser-level
  // attachment pauses popup navigation before its first request; page-level
  // attachment alone covers frames/workers but misses opener-created pages.
  await cdp.call('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
  }, { sessionId: null })
}
