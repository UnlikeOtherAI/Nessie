import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { smsCountryName } from '../../../facades/sms/display'

import { useTranslation } from 'react-i18next'
import { DataTable } from '../../shared/DataTable'
import { Section } from '../../shared/PageBody'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useSmsDirectory } from '../../../facades/sms/hooks'
import { SmsQuery, SmsStatus } from './SmsPage'
import { TeamNumberPrepaid } from './TeamNumberPrepaid'
import { NumberDestination } from './NumberDestination'
import { SmsAvailability } from './SmsAvailability'
import { NumberScopePill } from './NumberScopePill'
import { NumberOwner } from './NumberOwner'
import { NumberCalls } from './NumberCalls'

export const useTeamNumberList = (teamId: string) => {
  const { t } = useTranslation('sms')
  const directory = useSmsDirectory(teamId)
  const navigate = useOpenRoute()
  const destination = (number: NonNullable<typeof directory.data>['numbers'][number]) => {
    const personalAssistant = t('voicePersonalAssistantNamed', { name: number.personalOwnerName ?? t('memberUnavailable') })
    if (!number.smsCapable) {
      if (!number.voiceAllowed) return t('callsOff')
      return number.voiceAgentName ?? (number.personalOwnerSubject ? personalAssistant : t('callsOff'))
    }
    return number.agentName ?? (number.personalOwnerSubject
      ? number.automaticReplies ? personalAssistant : t('numberChooseTextResponder')
      : t('clientsInbox'))
  }
  return { t, directory, navigate, destination }
}

const TeamNumberList = ({ teamId }: { teamId: string }) => {
  const { t, directory, navigate, destination } = useTeamNumberList(teamId)
  return <SmsQuery query={directory}>{() => <>
    <p className="text-sm text-[color:var(--tx2)]">{t('teamAssignmentExplanation')}</p>
    <DataTable label={t('phoneNumbers')} layout="fixed" expandable={false} rows={directory.data?.numbers ?? []}
      rowKey={(row) => row.id} empty={t('noTeamNumbers')}
      rowActionLabel={(row) => row.name}
      onRowClick={(row) => void navigate('/admin/teams/' + teamId + '/phone-numbers/' + row.id)} columns={[
        { key: 'name', header: t('number'), render: (row) => <div><span>{row.name}</span>
          <div className="mt-1"><NumberScopePill number={row} /></div>
          {row.name !== row.number && <p className="text-xs text-[color:var(--tx2)]">{row.number}</p>}
          <div className="grid gap-2 sm:hidden"><p>{destination(row)}</p>
            <SmsStatus status={row.status} /></div></div> },
        { key: 'agent', header: t('destination'), secondary: true, render: destination },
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

export const SelectedTeamNumber = ({ teamId, numberId }: { teamId: string; numberId: string }) => {
  const { t, i18n } = useTranslation('sms')
  const directory = useSmsDirectory(teamId)
  const number = directory.data?.numbers.find((row) => row.id === numberId)
  return <SmsQuery query={directory} empty={!number}>{() => number && <>
    <Section title={number.name} description={number.description}>
      <NumberScopePill number={number} />
      {number.name !== number.number && <p>{number.number}</p>}
      <p>{smsCountryName(number.country, i18n.resolvedLanguage)}</p>
      <p>{t('legalBusiness')}: {number.businessName}</p>
      <p>{t('team')}: {number.teamName}</p><div><SmsStatus status={number.status} /></div>
      {number.smsCapable && number.status === 'setup' && <p>{t('teamSetupNeeded')}</p>}
    </Section>
    {number.canManage && <NumberOwner number={number} />}
    <NumberDestination key={number.id} number={number} />
    {number.canManage && <NumberCalls number={number} />}
    {number.canManage && number.smsCapable && number.teamId && <TeamNumberPrepaid key={number.id + '-prepaid'} number={number} />}
  </>}</SmsQuery>
}
