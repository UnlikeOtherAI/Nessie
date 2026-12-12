import type { AccountRecord } from '@nessie/schemas'

/**
 * Admin › Email addresses: the team's shared addresses, the wizard that adds
 * one, and each address's own page — the same account page Company
 * connections opens, with its Back returning here.
 */
export const EMAIL_ADDRESSES_PATH = '/admin/email-addresses'
export const ADD_EMAIL_ADDRESS_PATH = `${EMAIL_ADDRESSES_PATH}/new`
export const ADD_CLIENTS_EMAIL_ADDRESS_PATH = `${ADD_EMAIL_ADDRESS_PATH}?clients=1`

export const emailAddressPath = (account: Pick<AccountRecord, 'id'>): string =>
  `${EMAIL_ADDRESSES_PATH}/${account.id}`
