import type { BillingHostedRedirectResponse } from '@unlikeotherai/billing-statement-protocol'
import { NativeAuthorizationOpenError, openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { assertCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { rememberBillingPurchaseId } from '../../lib/billing-return-state'

export const BILLING_HOSTED_OPENED_EVENT = 'nessie:billing-hosted-opened'

/** Keep the hosted handoff in the mutation; desktop opener rejection uses its visible error path. */
export const openBillingHostedRedirect = async (
  result: BillingHostedRedirectResponse,
  context: TeamContentContext,
  checkoutWindow?: Window | null,
): Promise<BillingHostedRedirectResponse> => {
  assertCurrentTeamContent(context)
  if (checkoutWindow !== undefined) {
    if (!checkoutWindow || checkoutWindow.closed) throw new NativeAuthorizationOpenError('failed')
    checkoutWindow.opener = null
    checkoutWindow.location.replace(result.redirect_url)
    return result
  }
  // Replace or clear the previous opaque reference before leaving the app.
  rememberBillingPurchaseId(result.purchase_id ?? null)
  // The API has already pinned the HTTPS Stripe host. Never accept a caller return URL.
  const destination = await openExternalAuthorizationUrl(result.redirect_url, { requireMobileAcknowledgement: true })
  assertCurrentTeamContent(context)
  if (destination === 'browser') window.location.assign(result.redirect_url)
  else window.dispatchEvent(new Event(BILLING_HOSTED_OPENED_EVENT))
  return result
}
