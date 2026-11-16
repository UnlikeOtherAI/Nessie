import { CLOUD_BROWSER_ERROR_CODES as codes, CloudBrowserError, isCloudBrowserError } from '@nessie/browser-cloud'
import { UoaBillingError } from './errors.js'
import { BillingTeamError } from './team.js'

/** Preserve UOA's structured refusal. Customer funding cannot repair a provider tariff or runtime key. */
export const withBrowserBillingErrors = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work() } catch (error) {
    if (isCloudBrowserError(error)) throw error
    if (error instanceof BillingTeamError)
      throw new CloudBrowserError(codes.BILLING_ACCESS_REQUIRED,
        'Sign in again and check access to the selected team before opening this browser.', 403)
    if (error instanceof UoaBillingError) {
      const source = error.upstream?.code ?? error.code
      const status = error.upstream?.statusCode ?? error.statusCode
      if (status === 402 && ['NESSIE_BILLING_SETUP_REQUIRED', 'BILLING_SEAT_PAYMENT_REQUIRED'].includes(source))
        throw new CloudBrowserError(codes.BILLING_PAYMENT_REQUIRED,
          'Billing needs attention before this browser can open. Open Billing or contact your organisation administrator.', 402)
      if (source === 'BILLING_BROWSER_INSUFFICIENT_CREDITS' && status === 402)
        throw new CloudBrowserError(codes.INSUFFICIENT_CREDITS,
          'There are not enough prepaid credits for this browser. Open Billing to add or request credits.', 402)
      if (source === 'BUDGET_CREDITS_EXHAUSTED' && status === 402)
        throw new CloudBrowserError(codes.BUDGET_EXCEEDED,
          'A spending limit blocks this browser. Review the applicable budget in Billing.', 402)
      if (error.code === 'UOA_BILLING_UNCONFIGURED' || (source === 'UNAUTHORIZED' && status === 401) || [
        'BILLING_BROWSER_TARIFF_UNAVAILABLE', 'BILLING_BROWSER_LIVE_CREDITS_REQUIRED',
        'BILLING_APP_CREDENTIAL_REVOKED', 'BILLING_APP_KEY_PURPOSE_MISMATCH',
      ].includes(source))
        throw new CloudBrowserError(codes.BILLING_SETUP_REQUIRED,
          'Ask a Nessie instance superuser to review the browser tariff and billing connection in UnlikeOtherAI.', 503)
      if (source === 'BUDGET_EVIDENCE_INCOMPLETE')
        throw new CloudBrowserError(codes.BILLING_UNAVAILABLE,
          'Cloud browser billing is awaiting usage reconciliation. Try again later.', 503)
      if (['UOA_BILLING_SSO_REQUIRED', 'UOA_BILLING_REAUTH_REQUIRED', 'UOA_BILLING_FORBIDDEN'].includes(error.code))
        throw new CloudBrowserError(codes.BILLING_ACCESS_REQUIRED,
          'Sign in again and check access to the selected team before opening this browser.', 403)
    }
    throw new CloudBrowserError(codes.BILLING_UNAVAILABLE,
      'Cloud browser billing is temporarily unavailable. Try again later.', 503)
  }
}
