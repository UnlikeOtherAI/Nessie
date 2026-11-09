import {
  BILLING_AUTHORITY_PROTOCOL_HEADER,
  BILLING_AUTHORITY_PROTOCOL_VERSION,
  BILLING_ORGANISATION_CAPABILITIES_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH,
  BILLING_CREDITS_PROTOCOL_HEADER,
  BILLING_CREDITS_PROTOCOL_VERSION,
  BILLING_CREDITS_READ_PATH,
  BILLING_CREDITS_TOP_UP_PATH,
  BILLING_LOCALE_HEADER,
  BILLING_MODE_PROTOCOL_HEADER,
  BILLING_MODE_PROTOCOL_VERSION,
  BILLING_ORG_REGION_PATH,
  BILLING_PRESENTATION_HEADER,
  BILLING_PRESENTATION_VERSION,
  BILLING_RECURRING_ADDONS_READ_PATH,
  BILLING_REGION_PROTOCOL_HEADER,
  BILLING_REGION_PROTOCOL_VERSION,
  type BillingCustomerLocale,
} from '@unlikeotherai/billing-statement-protocol'

const regionPaths = new Set(['/billing/v1/organisation-billing', BILLING_ORG_REGION_PATH,
  '/billing/v1/organisation/region'])
const creditPaths = new Set<string>([BILLING_CREDITS_READ_PATH, BILLING_CREDITS_TOP_UP_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH, BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH, '/billing/v1/organisation/overview'])
const modeReadPaths = new Set<string>([BILLING_CREDITS_READ_PATH, BILLING_RECURRING_ADDONS_READ_PATH,
  '/billing/v1/customer-statement', '/billing/v2/customer-statement', '/billing/v1/organisation/overview'])

/** Negotiate display contracts at their owning endpoints, including the original action binding. */
export const billingProtocolHeaders = (
  path: string, locale?: BillingCustomerLocale, authorityProtocol = false,
): Record<string, string> => ({
  ...(authorityProtocol && path === BILLING_ORGANISATION_CAPABILITIES_PATH
    ? { [BILLING_AUTHORITY_PROTOCOL_HEADER]: BILLING_AUTHORITY_PROTOCOL_VERSION } : {}),
  ...(locale ? { [BILLING_PRESENTATION_HEADER]: BILLING_PRESENTATION_VERSION, [BILLING_LOCALE_HEADER]: locale } : {}),
  ...(creditPaths.has(path) ? { [BILLING_CREDITS_PROTOCOL_HEADER]: BILLING_CREDITS_PROTOCOL_VERSION } : {}),
  ...(regionPaths.has(path) ? { [BILLING_REGION_PROTOCOL_HEADER]: BILLING_REGION_PROTOCOL_VERSION } : {}),
  ...(modeReadPaths.has(path) ? { [BILLING_MODE_PROTOCOL_HEADER]: BILLING_MODE_PROTOCOL_VERSION } : {}),
})
