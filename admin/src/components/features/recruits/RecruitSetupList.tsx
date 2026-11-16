import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useNessieRecruitSetup } from '../../../facades/recruits/hooks'
import { Section } from '../../shared/PageBody'
import { Row, RowList } from '../../shared/RowList'
import { TodoStepMark } from '../agents/todos/TodoStepMark'
import { NESSIE_RECRUITS_SHELF_PATH, recruitSetupRows, type RecruitSetupRow } from './recruit-setup-view'

/** Each row's sentence; one literal key per state so the translation lint checks every one. */
const rowSentence = (row: RecruitSetupRow, t: TFunction<'recruits'>): string => {
  switch (row.kind) {
    case 'project_channel':
      return row.done ? t('setup.projectChannel.done') : t('setup.projectChannel.todo')
    case 'clients_role':
      return row.done ? t('setup.clientsRole.done') : t('setup.clientsRole.todo')
    case 'research':
      if (row.done) return t('setup.research.done')
      return row.unavailable ? t('setup.research.unavailable') : t('setup.research.todo')
    case 'client_records':
      return row.done ? t('setup.clientRecords.done') : t('setup.clientRecords.todo')
    case 'skill_published':
      return t('setup.skillPublished.todo')
  }
}

/**
 * A hired recruit's setup list, on its About page (docs/standards/nessie-recruits.md
 * → "Setup"). Each row is a live reading of the place that decides it and
 * opens the control that changes it; nothing is ticked here. It is absent for
 * any other agent and once every step is done.
 */
export const RecruitSetupList = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('recruits')
  const setup = useNessieRecruitSetup(agentId)
  const rows = recruitSetupRows(setup.data, agentId)
  if (rows.length === 0) return null
  return (
    <Section description={t('setup.description')} title={t('setup.title')}>
      <RowList label={t('setup.title')}>
        {rows.map((row) => (
          <Row
            data={{ 'data-setup-step': row.kind, 'data-setup-done': String(row.done) }}
            href={row.href}
            key={row.kind}
            leading={<TodoStepMark status={row.done ? 'completed' : 'pending'} />}
            title={rowSentence(row, t)}
            wrapTitle
          />
        ))}
      </RowList>
    </Section>
  )
}

/**
 * A doorway to the "Provided by Nessie" shelf, for a place where somebody
 * finds they have no agent for a job — a Clients channel's empty agent picker,
 * the website chat's "Who answers" step. It only links: hiring happens on the
 * shelf, where the person sees what they are hiring.
 */
export const HireRecruitDoorway = ({ className }: { className?: string }) => {
  const { t } = useTranslation('recruits')
  return (
    <Link className={className ?? 'text-[color:var(--lnk)] hover:underline'} data-testid="recruit-doorway"
      to={NESSIE_RECRUITS_SHELF_PATH}>
      {t('doorway.hireSalesDirector')}
    </Link>
  )
}
