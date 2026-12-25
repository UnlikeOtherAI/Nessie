import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useNessieRecruits, useNessieRecruitSetup, useSetNessieRecruitAccess } from '../../../facades/recruits/hooks'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { TodoStepMark } from '../agents/todos/TodoStepMark'
import { recruitAccessWords } from './recruit-access-words'
import { recruitSetupView, recruitShelfPath, type RecruitSetupRow } from './recruit-setup-view'

/** Each row's sentence; one literal key per state so the translation lint checks every one. */
export const rowSentence = (row: RecruitSetupRow, t: TFunction<'recruits'>): string => {
  switch (row.kind) {
    case 'project_channel':
      if (row.done) return t('setup.projectChannel.done')
      return row.canAct ? t('setup.projectChannel.todo') : t('setup.projectChannel.ask')
    case 'clients_role':
      if (row.done) return t('setup.clientsRole.done')
      if (row.needsRenewal) return row.canAct ? t('setup.clientsRole.renew') : t('setup.clientsRole.askRenew')
      return row.canAct ? t('setup.clientsRole.todo') : t('setup.clientsRole.ask')
    case 'research':
      if (row.done) return t('setup.research.done')
      if (!row.canAct) return t('setup.research.ask')
      return row.unavailable ? t('setup.research.unavailable') : t('setup.research.todo')
    case 'client_records_connected':
      if (row.done) return t('setup.clientRecordsConnected.done')
      return row.canAct ? t('setup.clientRecordsConnected.todo') : t('setup.clientRecordsConnected.ask')
    case 'client_records':
      if (row.done) return t('setup.clientRecords.done')
      return row.canAct ? t('setup.clientRecords.todo') : t('setup.clientRecords.ask')
    case 'access': {
      // Every access row carries its access (`recruitSetupView`).
      if (!row.access) return ''
      const words = recruitAccessWords(row.access, t)
      if (row.done) return words.done
      return row.canAct ? words.todo : words.ask
    }
    case 'skill_published':
      return t('setup.skillPublished.todo')
  }
}

/**
 * An access row's switch: on is held. A reader who may give or take it has the
 * switch; one who may not has the sentence naming who can. It saves on press.
 */
const AccessSwitch = ({ agentId, row }: { agentId: string; row: RecruitSetupRow }) => {
  const { t } = useTranslation('recruits')
  const update = useSetNessieRecruitAccess(agentId)
  if (!row.access || !row.canAct) return null
  const words = recruitAccessWords(row.access, t)
  const access = row.access
  return (
    <span className="flex items-center gap-2">
      {update.isError ? <Notice role="alert" size="sm" tone="danger">{t('access.failed')}</Notice> : null}
      <Switch
        checked={row.done}
        disabled={update.isPending}
        label={words.offer}
        onChange={(enabled) => update.mutate({ access, enabled })}
      />
    </span>
  )
}

/**
 * Whether this viewer saw the ready line on an earlier visit; a per-viewer
 * convenience only. The first visit stores this page load's mark, so the line
 * stays while the page re-renders or remounts About in the same visit, and is
 * gone on the next one.
 */
const READY_SEEN_KEY = (agentId: string) => `nessie.recruitSetupReady.${agentId}`
const THIS_VISIT = `${Date.now()}-${Math.random().toString(36).slice(2)}`
export const seenOnEarlierVisit = (agentId: string): boolean => {
  try {
    const stored = window.localStorage.getItem(READY_SEEN_KEY(agentId))
    if (stored === null) {
      window.localStorage.setItem(READY_SEEN_KEY(agentId), THIS_VISIT)
      return false
    }
    return stored !== THIS_VISIT
  } catch {
    // Without storage the line shows again next time; nothing is lost.
    return false
  }
}

/** Once every step is done the list gives way to one line, once per viewer. */
const ReadyLine = ({ agentId, channelId }: { agentId: string; channelId: string | null }) => {
  const { t } = useTranslation('recruits')
  const [seen] = useState(() => seenOnEarlierVisit(agentId))
  if (seen) return null
  return (
    <p className="text-sm text-[color:var(--tx2)]" data-testid="recruit-setup-ready">
      {t('setup.ready')}{' '}
      {channelId ? (
        <Link className="text-[color:var(--lnk)] hover:underline" to={`/channels/${encodeURIComponent(channelId)}`}>
          {t('setup.readyOpen')}
        </Link>
      ) : t('setup.readyOpen')}
    </p>
  )
}

/**
 * A hired recruit's setup list, on its About page (docs/standards/nessie-recruits.md
 * → "Setup"). Each row is a live reading of the place that decides it: one the
 * reader can do opens the exact control, one they cannot names who can.
 * Nothing is ticked here. It is absent for any other agent.
 */
export const RecruitSetupList = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('recruits')
  const setup = useNessieRecruitSetup(agentId)
  const view = recruitSetupView(setup.data, agentId)
  // Loading and a failed read keep the section, so neither reads as "nothing to set up".
  if (setup.isSuccess && view.kind === 'none') return null
  if (view.kind === 'ready') return <ReadyLine agentId={agentId} channelId={view.channelId} />
  return (
    <Section description={t('setup.description')} title={t('setup.title')}>
      <QueryState className="py-4" errorLabel={t('setup.error')} loadingLabel={t('setup.loading')} query={setup}>
        {() => view.kind !== 'rows' ? null : (
          <RowList label={t('setup.title')}>
            {view.rows.map((row) => (
              <Row
                data={{ 'data-setup-step': row.id, 'data-setup-done': String(row.done) }}
                href={row.href ?? undefined}
                key={row.id}
                leading={<TodoStepMark status={row.done ? 'completed' : 'pending'} />}
                title={rowSentence(row, t)}
                trailing={row.access ? <AccessSwitch agentId={agentId} row={row} /> : undefined}
                wrapTitle
              />
            ))}
          </RowList>
        )}
      </QueryState>
    </Section>
  )
}

/**
 * A doorway to the "Provided by Nessie" shelf, for a Clients channel that has
 * no agent drafting or replying — its agent picker, the website chat's "Who
 * answers" step. It carries the channel, so the hire returns to it. It shows
 * only while the team can still hire a recruit there; a hired one is already
 * in the picker. It only links: hiring happens on the shelf, where the person
 * sees what they are hiring.
 */
export const HireRecruitDoorway = ({ className, endpointId }: { className?: string; endpointId: string }) => {
  const { t } = useTranslation('recruits')
  const recruits = useNessieRecruits()
  const hireable = recruits.data?.recruits.some((recruit) => recruit.canHire && !recruit.hiredAgentId) ?? false
  if (!hireable) return null
  return (
    <Link className={className ?? 'text-[color:var(--lnk)] hover:underline'} data-testid="recruit-doorway"
      to={recruitShelfPath(endpointId)}>
      {t('doorway.hireSalesDirector')}
    </Link>
  )
}
