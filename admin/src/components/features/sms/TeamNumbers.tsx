import { smsCountryName } from '../../../facades/sms/display'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { SwitchRow } from '../../shared/SwitchRow'
import { RecipientBar } from '../../shared/RecipientBar'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAgents } from '../../../facades/agents/hooks'
import { useSmsAction, useSmsDirectory, useSmsAgentCandidates } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsQuery, SmsStatus } from './SmsPage'
import { TeamNumberPrepaid } from './TeamNumberPrepaid'
import { isSmsPrepaidUnavailable } from '../../../facades/sms/errors'
import { SmsAvailability } from './SmsAvailability'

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
    {me?.context.teamId === teamId ? <SmsAvailability audience="team">{() => <TeamNumberList teamId={teamId} />}
    </SmsAvailability> : <p>{t('selectTeamFirst')}</p>}
  </SettingsPanel>
}

const AgentAssignment = ({ number }: { number: SmsNumber }) => {
  const { t } = useTranslation('sms')
  const { token } = useAuthSession()
  const agents = useAgents()
  const candidates = useSmsAgentCandidates(number.teamId ?? '', number.id)
  const [agentId, setAgentId] = useState(number.agentId)
  const [automaticReplies, setAutomaticReplies] = useState(number.automaticReplies)
  const action = useSmsAction()
  // With exactly one agent who can take the number, it is offered already chosen; saving stays the person's.
  const onlyCandidate = candidates.data?.agents.length === 1 ? candidates.data.agents[0]?.agentId : undefined
  const [offered, setOffered] = useState(false)
  useEffect(() => {
    if (offered || number.agentId || !onlyCandidate) return
    setOffered(true)
    setAgentId(onlyCandidate)
  }, [offered, number.agentId, onlyCandidate])
  return <Section title={t('responsibleAgent')} description={t('agentExplanation')}>
    <SmsQuery query={candidates}>{() => <SmsQuery query={agents}>{() => <RecipientBar
      agents={(agents.data ?? []).filter((agent) => agent.id === number.agentId
        || candidates.data?.agents.some((candidate) => candidate.agentId === agent.id))} users={[]} token={token}
      recipients={agentId ? [{ kind: 'agent', id: agentId }] : []}
      onChange={(recipients) => setAgentId(recipients.at(-1)?.id ?? null)} label={t('responsibleAgent')}
      placeholder={t('chooseAgent')} autoFocus={false} closeAfterSelection disabled={!number.canManage} />}</SmsQuery>}</SmsQuery>
    <SwitchRow checked={automaticReplies} disabled={!agentId || !number.canManage}
      onChange={setAutomaticReplies} label={t('automaticReplies')} description={t('automaticRepliesExplanation')} />
    <p className="text-sm text-[color:var(--tx2)]">{t('prepaidMessages')}</p>
    {agentId && <p className="text-sm text-[color:var(--tx2)]">{t('prepaid.agentConsent')}</p>}
    <SmsError error={!action.error ? undefined : isSmsPrepaidUnavailable(action.error)
      ? t('prepaid.agentBillingUnavailable') : formErrorMessage(action.error, action.error.message)} />
    <div><button type="button" className="admin-button admin-button-primary"
      disabled={action.isPending || !number.canManage}
      onClick={() => action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id,
        body: { agentId, mode: agentId && automaticReplies ? 'auto' : 'on_request', revision: number.revision,
          prepaidConsent: Boolean(agentId) } })}>
      {t('saveAssignment')}
    </button></div>
  </Section>
}

export const SelectedTeamNumber = ({ teamId, numberId }: { teamId: string; numberId: string }) => {
  const { t, i18n } = useTranslation('sms')
  const directory = useSmsDirectory(teamId)
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  return <SmsQuery query={directory} empty={!number}>{() => number && <>
    <Section title={number.name + ' · ' + number.number} description={number.description}>
      <p>{smsCountryName(number.country, i18n.resolvedLanguage)}</p>
      <p>{t('legalBusiness')}: {number.businessName}</p>
      <p>{t('team')}: {number.teamName}</p><div><SmsStatus status={number.status} /></div>
      {number.status === 'setup' && <p>{t('teamSetupNeeded')}</p>}
    </Section>
    {number.canManage ? <AgentAssignment key={number.id} number={number} />
      : <Section title={t('responsibleAgent')}><p>{number.agentName ?? t('unassigned')}</p>
        <SwitchRow checked={number.automaticReplies} disabled onChange={() => undefined}
          label={t('automaticReplies')} />
      </Section>}
    {number.canManage && number.teamId && <TeamNumberPrepaid key={number.id + '-prepaid'} number={number} />}
  </>}</SmsQuery>
}
