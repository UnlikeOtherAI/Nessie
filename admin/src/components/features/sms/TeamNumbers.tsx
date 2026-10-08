import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { RecipientBar } from '../../shared/RecipientBar'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAgents } from '../../../facades/agents/hooks'
import { useSmsAction, useSmsDirectory } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsPage, SmsQuery, SmsStatus } from './SmsPage'

const TeamNumberList = ({ teamId }: { teamId: string }) => {
  const { t } = useTranslation('sms')
  const directory = useSmsDirectory(teamId)
  const navigate = useNavigate()
  return <SmsQuery query={directory}>{() => <>
    <p className="text-sm text-[color:var(--tx2)]">{t('teamAssignmentExplanation')}</p>
    <DataTable label={t('phoneNumbers')} layout="fixed" expandable={false} rows={directory.data?.numbers ?? []}
      rowKey={(row) => row.id} empty={t('noTeamNumbers')}
      rowActionLabel={(row) => row.name}
      onRowClick={(row) => void navigate('/admin/teams/' + teamId + '/phone-numbers/' + row.id)} columns={[
        { key: 'name', header: t('number'), render: (row) => <div><span>{row.name}</span>
          <p className="text-xs text-[color:var(--tx2)]">{row.number}</p>
          <div className="grid gap-2 sm:hidden"><p>{row.agentName ?? t('unassigned')}</p>
            <SmsStatus status={row.status} /></div></div> },
        { key: 'agent', header: t('responsibleAgent'), secondary: true, render: (row) => row.agentName ?? t('unassigned') },
        { key: 'status', header: t('statusLabel'), secondary: true, render: (row) => <SmsStatus status={row.status} /> },
      ]} />
  </>}</SmsQuery>
}

export const TeamNumbersPanel = ({ teamId, host }: { teamId: string; host: SettingsTabHostProps }) => {
  const { t } = useTranslation('sms')
  const { me } = useAuthSession()
  return <SettingsPanel title={t('phoneNumbers')} host={host}>
    {me?.context.teamId === teamId ? <TeamNumberList teamId={teamId} /> : <p>{t('selectTeamFirst')}</p>}
  </SettingsPanel>
}

const AgentAssignment = ({ number }: { number: SmsNumber }) => {
  const { t } = useTranslation('sms')
  const { token } = useAuthSession()
  const agents = useAgents()
  const [agentId, setAgentId] = useState(number.agentId)
  const [automaticReplies, setAutomaticReplies] = useState(number.automaticReplies)
  const action = useSmsAction()
  return <Section title={t('responsibleAgent')} description={t('agentExplanation')}>
    <SmsQuery query={agents}>{() => <RecipientBar agents={agents.data ?? []} users={[]} token={token}
      recipients={agentId ? [{ kind: 'agent', id: agentId }] : []}
      onChange={(recipients) => setAgentId(recipients.at(-1)?.id ?? null)} label={t('responsibleAgent')}
      placeholder={t('chooseAgent')} autoFocus={false} closeAfterSelection disabled={!number.canManage} />}</SmsQuery>
    <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={automaticReplies}
      disabled={!agentId || !number.canManage} onChange={(event) => setAutomaticReplies(event.target.checked)} />
      {t('automaticReplies')}</label>
    <p className="text-sm text-[color:var(--tx2)]">{t('automaticRepliesExplanation')}</p>
    <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
    <div><button type="button" className="admin-button admin-button-primary"
      disabled={action.isPending || !number.canManage}
      onClick={() => action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id,
        body: { agentId, automaticReplies: Boolean(agentId) && automaticReplies, revision: number.revision } })}>
      {t('saveAssignment')}
    </button></div>
  </Section>
}

const SelectedTeamNumber = ({ teamId, numberId }: { teamId: string; numberId: string }) => {
  const { t } = useTranslation('sms')
  const directory = useSmsDirectory(teamId)
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  return <SmsQuery query={directory} empty={!number}>{() => number && <>
    <Section title={number.name + ' · ' + number.number} description={number.description}>
      <p>{t(`countries.${number.country}`)} · {number.businessName}</p>
      <p>{t('team')}: {number.teamName}</p><div><SmsStatus status={number.status} /></div>
    </Section>
    <AgentAssignment key={number.id} number={number} />
  </>}</SmsQuery>
}

export const SmsTeamNumberPage = () => {
  const { t } = useTranslation('sms')
  const { teamId = '', numberId = '' } = useParams()
  const { me } = useAuthSession()
  return <SmsPage title={t('teamNumber')} back={'/admin/teams/' + teamId + '?tab=phoneNumbers'} help="help.team">
    {me?.context.teamId === teamId ? <SelectedTeamNumber teamId={teamId} numberId={numberId} />
      : <p>{t('selectTeamFirst')}</p>}
  </SmsPage>
}
