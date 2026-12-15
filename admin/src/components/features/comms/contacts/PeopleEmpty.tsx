import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { EmptyState } from '../../../shared/EmptyState'

const primary = 'admin-button admin-button-primary admin-button-compact'
const secondary = 'admin-button admin-button-secondary admin-button-compact'

/** Why a People list has no rows, as the page knows it. */
export type PeopleEmptyReason =
  /** A list the address names that the team no longer has. */
  | { kind: 'listGone' }
  /** One of the team's lists, with nobody in it. */
  | { kind: 'listEmpty'; list: string | null }
  /** A lifecycle stage, where the team keeps no CRM to have stages. */
  | { kind: 'noAuthority' }
  /** A lifecycle stage across several CRMs, which is not one list. */
  | { kind: 'needsTeam' }
  /** Nothing matched the search or filters; `crm` says who searched. */
  | { kind: 'noMatch'; crm: boolean }
  /** Everyone who wrote is in the CRM. */
  | { kind: 'allLinked' }
  /** Nobody at all yet; `crm` says whether there is a CRM to add them to. */
  | { kind: 'nobody'; crm: boolean }

/**
 * The one thing to say, and do, where People has no rows
 * (docs/plans/2026-10-16-clients-people-list.md §1): a team without a CRM is
 * pointed at choosing one, and a team with one at adding someone.
 */
export const PeopleEmpty = ({ canAddChannel, canConfigureCrm, onAdd, peopleHref, reason }: {
  canAddChannel: boolean
  canConfigureCrm: boolean
  /** Add contacts, onto the list on screen when there is one. */
  onAdd: () => void
  /** People itself, where a list that is gone sends the reader. */
  peopleHref: string
  reason: PeopleEmptyReason
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
  const add = (label: string) => <button className={primary} onClick={onAdd} type="button">{label}</button>
  switch (reason.kind) {
    case 'listGone':
      return (
        <EmptyState action={<Link className={secondary} to={peopleHref}>{t('lists.openAll')}</Link>}>
          {t('lists.gone')}
        </EmptyState>
      )
    case 'listEmpty':
      // An empty list has one thing to do, and the empty state says it.
      return (
        <EmptyState action={reason.list ? add(t('lists.addTo', { list: reason.list })) : undefined}>
          {t('lists.empty')}
        </EmptyState>
      )
    case 'noAuthority':
      return (
        <EmptyState action={canConfigureCrm
          ? <Link className={primary} to="/admin/apps/deep-crm">{tComms('dashboard.lifecycle.setUp')}</Link> : undefined}>
          {canConfigureCrm
            ? tComms('dashboard.lifecycle.notConfigured')
            : `${tComms('dashboard.lifecycle.notConfigured')} ${tComms('dashboard.lifecycle.askAdmin')}`}
        </EmptyState>
      )
    case 'needsTeam':
      return <EmptyState>{tComms('dashboard.lifecycle.needsTeam')}</EmptyState>
    case 'noMatch':
      return <EmptyState>{t(reason.crm ? 'contacts.noMatchCrm' : 'contacts.noMatch')}</EmptyState>
    case 'allLinked':
      return <EmptyState>{t('unlinked.empty')}</EmptyState>
    case 'nobody':
      // With a CRM the way in is adding someone; without one, choosing where
      // people are kept, or a channel somebody can write to.
      return reason.crm ? (
        <EmptyState action={add(t('add.title'))}>{t('contacts.empty')}</EmptyState>
      ) : (
        <EmptyState action={canConfigureCrm ? (
          <Link className={primary} to="/admin/apps/deep-crm">{t('create.configure')}</Link>
        ) : canAddChannel ? (
          <Link className={primary} to="/comms/dashboard">{t('contacts.connectChannel')}</Link>
        ) : undefined}>
          {`${t('contacts.emptyNoCrm')}${canConfigureCrm ? '' : ` ${t('create.askAdmin')}`}`}
        </EmptyState>
      )
  }
}
