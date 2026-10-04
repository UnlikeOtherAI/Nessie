import type { BillingHostedRedirectResponse } from '@unlikeotherai/billing-statement-protocol'
import i18n from '../../i18n/i18n'
import { NativeAuthorizationOpenError, openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { assertCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'

export const BILLING_HOSTED_OPENED_EVENT = 'nessie:billing-hosted-opened'

/** Keep the hosted handoff in the mutation; desktop opener rejection uses its visible error path. */
export const openBillingHostedRedirect = async (
  result: BillingHostedRedirectResponse,
  context: TeamContentContext,
): Promise<BillingHostedRedirectResponse> => {
  assertCurrentTeamContent(context)
  // The API has already pinned the HTTPS Stripe host. Never accept a caller return URL.
  let destination
  try {
    destination = await openExternalAuthorizationUrl(result.redirect_url, { requireMobileAcknowledgement: true })
  } catch (error) {
    assertCurrentTeamContent(context)
    if (!(error instanceof NativeAuthorizationOpenError)) throw error
    const key = {
      failed: 'openFailed', unconfirmed: 'openUnconfirmed', unsupported: 'openUnsupported',
    } as const
    throw new Error(i18n.t(`billing:checkout.${key[error.code]}`))
  }
  assertCurrentTeamContent(context)
  if (destination === 'browser') window.location.assign(result.redirect_url)
  else window.dispatchEvent(new Event(BILLING_HOSTED_OPENED_EVENT))
  return result
}
