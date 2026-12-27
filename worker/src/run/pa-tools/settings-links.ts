/**
 * The settings pages a tool sends a person to, as the Markdown links a chat message renders. A bare
 * path in a tool's words reaches the reader as raw text they cannot press.
 */
export const GOOGLE_SETTINGS_LINK = '[Google settings](/settings/google)'
/** Where a person connects Microsoft and grants or blocks its permissions. */
export const MICROSOFT_365_LINK = '[Microsoft 365](/admin/apps/integrations/microsoft-365)'
export const CONNECTED_ACCOUNTS_LINK = '[Connected accounts](/settings/accounts)'
export const EMAIL_ACCOUNTS_LINK = '[Connected accounts › Email](/settings/accounts?tab=mail)'

/** One connected Google or Microsoft account's own page. */
export const accountPermissionsLink = (connectionId: string): string =>
  `[Permissions](/settings/accounts/comms:${connectionId})`
