import type { AccountRecord } from '@nessie/schemas'
import { connectedAccountsPath, type ConnectionTab } from '../../../facades/connections/connection-tabs'
import { EMAIL_ADDRESSES_PATH } from '../email-addresses/email-address-paths'

export type Home = 'personal' | 'company' | 'google' | 'email'

export const rawId = (account: Pick<AccountRecord, 'id'>): string => account.id.slice(account.id.indexOf(':') + 1)

const TAB_FOR_PURPOSE: Record<AccountRecord['purpose'], ConnectionTab> = {
  ai: 'ai',
  apps: 'apps',
  browsers: 'browsers',
  chat: 'chat',
  mail: 'mail',
  tickets: 'tickets',
}

/** Where Back returns: the tab or the page that lists this account. */
export const listPath = (home: Home, account: AccountRecord | undefined): string => {
  if (home === 'google') return '/settings/google'
  if (home === 'email') return EMAIL_ADDRESSES_PATH
  if (home === 'personal') return connectedAccountsPath(account ? TAB_FOR_PURPOSE[account.purpose] : 'mail')
  return '/admin/connections'
}
