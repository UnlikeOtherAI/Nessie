import type { DelegatedTicketOwner } from '@nessie/schemas'
import i18n from '../../i18n/i18n'

/** Same owner attribution in assignments, comments and work; the star has readable words. */
export const delegatedTicketName = (owner: Pick<DelegatedTicketOwner, 'name'>): string =>
  i18n.t('delegatedTicket.identity', { ns: 'common',
    name: owner.name ?? i18n.t('delegatedTicket.formerMember', { ns: 'common' }) })

export const delegatedTicketAccessibleName = (owner: Pick<DelegatedTicketOwner, 'name'>): string =>
  i18n.t('delegatedTicket.label', { ns: 'common',
    name: owner.name ?? i18n.t('delegatedTicket.formerMember', { ns: 'common' }) })
