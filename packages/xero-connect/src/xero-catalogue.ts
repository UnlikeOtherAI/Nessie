/**
 * Where Xero signs a person in, and what Nessie's Xero connector asks for.
 * Nessie's app manifest carries these for the one `xero` entry
 * (`packages/nessie-apps/apps/xero.json`, held equal by `@nessie/mcp-manage`'s
 * `nessie-apps-row-material` test); docs/standards/xero.md states the rule.
 */

/** The first-party provider id (`McpFirstPartyProviderSchema`). */
export const XERO_PROVIDER = 'xero'

export const XERO_OAUTH_AUTHORIZATION_URL = 'https://login.xero.com/identity/connect/authorize'
export const XERO_OAUTH_TOKEN_URL = 'https://identity.xero.com/connect/token'

/**
 * Reading the books, drafting supplier bills with their files, and creating
 * contacts — and nothing that moves money. `accounting.payments`,
 * `accounting.banktransactions`, `accounting.manualjournals`, the broad
 * `accounting.transactions`, payroll and bank feeds are never requested, so a
 * token Nessie holds cannot pay whatever is sent with it.
 */
export const XERO_OAUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'accounting.invoices',
  'accounting.contacts',
  'accounting.attachments',
  'accounting.settings.read',
] as const
