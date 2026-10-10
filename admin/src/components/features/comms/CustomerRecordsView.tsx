import type { ReactNode } from 'react'
import { PageBody, PageFooter } from '../../shared/PageBody'
import type { CommsContactListRow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useCustomerDirectory } from '../../../facades/comms-crm/hooks'
import type { CommsTeam } from '../../../facades/comms/teams'
import { Notice } from '../../primitives/Notice'
import { EmptyState } from '../../shared/EmptyState'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { ContactsTable } from './contacts/ContactsTable'

/**
 * The same Contacts table, with live CRM rows rather than channel traffic.
 * A record is added to the active team's CRM, so "not set up yet" and its
 * doorway speak of that team, whatever other teams the directory lists.
 */
export const CustomerRecordsView = ({ activeHasCrm, canConfigure, query, teamId, teams, toolbar }: {
  /** The active team has a CRM chosen; another team's does not count. */
  activeHasCrm: boolean
  /** The reader may choose the active team's CRM. */
  canConfigure: boolean
  query: string
  teamId: string
  teams: Array<CommsTeam & { externalTeamId: string | null }>
  toolbar?: ReactNode
}) => {
  const { t } = useTranslation('commsCrm')
  const list = useCustomerDirectory(teamId, query)
  const page = list.query.data?.data
  const unavailable = page?.scopes.filter((scope) => scope.status !== 'ready') ?? []
  const moreTeams = !teamId && page?.scopes.some((scope) => scope.nextCursor)
  const rows: CommsContactListRow[] = list.items.map((record) => ({
    kind: 'record', record,
    seed: `${record.key.provider}:${record.key.teamId}:${record.key.recordId}`,
  }))

  // A toolbar over no records searches nothing; it waits for a first record,
  // unless a search is what emptied the list.
  const bareList = !query.trim() && list.query.isSuccess && list.items.length === 0
  return (
    <div className="flex min-h-0 flex-1 flex-col">
    <PageBody className="gap-4">{bareList ? null : toolbar}
    <QueryState errorLabel={t('records.loadFailed')} loadingLabel={t('loading')} query={list.query}>
      {() => <div className="grid gap-3">
        {unavailable.length > 0 ? <Notice tone="warning">
          {t('records.unavailable', { teams: unavailable.map((scope) =>
            teams.find((team) => team.id === scope.teamId)?.name ?? t('create.team')).join(', ') })}
        </Notice> : null}
        {moreTeams ? <Notice tone="info">{t('records.chooseTeamToContinue')}</Notice> : null}
        <ContactsTable empty={(
          <EmptyState action={!activeHasCrm && canConfigure ? (
            <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/crm-settings">
              {t('create.configure')}
            </Link>
          ) : undefined}
          >{query.trim() ? t('contacts.noMatch')
            : !activeHasCrm ? `${t('create.noCrm')}${canConfigure ? '' : ` ${t('create.askAdmin')}`}`
              : t('records.empty')}</EmptyState>
        )} loading={false} rows={rows} teams={teams.map((team) => ({
          id: team.externalTeamId ?? team.id, name: team.name,
        }))}
        />

      </div>}
    </QueryState>
    </PageBody>
    {teamId ? <PageFooter><PaginationFooter {...list} /></PageFooter> : null}
    </div>
  )
}
