import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useAgentAccessMailboxChoices, useAgentAccessCredentialMailboxes, useExpandProgramTeams,
  type AgentAccessCredentialMailbox,
} from '../../../facades/agent-access/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { countOtherProgramTeams } from '../../../components/features/paired-agents/authorization-team-steps'
import { mailboxProviderLabel } from '../../../components/features/paired-agents/paired-agent-presentation'
import type { PairedAgentRow } from '../../../components/features/paired-agents/PairedAgentsTable'
import { useAdminList } from './AdminContent'
import type { ProgramAccess } from './program-access'

export function useProgramTeams(credential: PairedAgentRow, access: ProgramAccess): AdminItem[] {
  const { me } = useAuthSession()
  const { t } = useTranslation('settings')
  const { teamId, teams, canAdd, canExpand, showMail, chooseMail } = access
  const team = activeTeam(me)?.label ?? teamId ?? ''
  const [all, setAll] = useState(false)
  const expand = useExpandProgramTeams()
  const choices = useAgentAccessMailboxChoices({
    enabled: chooseMail, requestKey: credential.id + ':' + teamId, teamId: teamId ?? null,
  })
  const mailboxes = useAgentAccessCredentialMailboxes({
    credentialId: credential.id, enabled: showMail && !!teamId, teamId: teamId ?? null,
  })
  const { state } = useAdminList()
  const items: AdminItem[] = []
  const describe = (box: AgentAccessCredentialMailbox) => [
    mailboxProviderLabel(box.source, t), box.address !== box.label && box.address,
    t(box.scope === 'personal' ? 'pairedAgents.mail.personal' : 'pairedAgents.mail.shared'),
  ].filter(Boolean).join(' · ')
  const mailFailure = t('pairedAgents.mail.loadFailed')
  // A refresh issues new server choices. Never reuse a checked native field for a different choice.
  const field = (index: number) => 'mail-' + choices.dataUpdatedAt + '-' + index
  const enableAll = canExpand && all
  if (teams) {
    const home = credential.homeTeamId === teamId
    const homeName = credential.teams?.find(entry => entry.id === credential.homeTeamId)?.name
    const explanation = !home && homeName
      ? t(canAdd ? 'pairedAgents.manageTeamsOtherHome' : 'pairedAgents.manageTeamsConnectedHome', { home: homeName, team })
      : t('pairedAgents.manageTeams')
    items.push({ id: 'manage', kind: 'row', label: t('pairedAgents.teamsTitle'),
      detail: credential.allTeams ? undefined : explanation })
    if (canExpand) {
      const selected = credential.teams?.map(row => row.name).join(', ') || t('pairedAgents.singleTeam', { team })
      items.push({ id: 'scope', kind: 'select', label: t('pairedAgents.teamsTitle'),
        selected: enableAll ? 'all' : 'selected', choices: [
          { id: 'selected', label: selected, run: () => setAll(false) },
          { id: 'all', label: t('pairedAgents.allTeams'), run: () => setAll(true) },
        ] })
      const count = countOtherProgramTeams(me, credential.teams?.map(entry => entry.id) ?? [])
      if (!enableAll && count > 0) items.push({ id: 'excluded-teams', kind: 'row',
        label: t('pairedAgents.otherTeamsExcluded', { count }) })
    }
    if (credential.allTeams || enableAll) items.push({ id: 'all', kind: 'notice', tone: 'warning',
      label: t('pairedAgents.allTeamsWarning') })
  }
  if (chooseMail) {
    const pending = state(choices, mailFailure)
    items.push({ id: 'choose', kind: 'row', label: t('pairedAgents.mail.chooseTitle', { team }) },
      { id: 'automatic', kind: 'notice', tone: 'warning',
        label: t('pairedAgents.mail.automatic') + ' ' + t('pairedAgents.mail.retention') })
    if (pending) items.push(...pending.map(item => ({ ...item, id: 'options-' + item.id })))
    else if (!choices.data?.length) items.push({ id: 'none', kind: 'row',
      label: t('pairedAgents.mail.noneToChoose', { team }) })
    else choices.data.forEach((box, index) => items.push({ id: field(index), kind: 'toggle', form: 'teams',
      label: box.label, detail: describe(box), value: 'false', disabled: expand.isPending }))
    items.push({ id: 'later', kind: 'row', label: t('pairedAgents.mail.later'),
      detail: t('pairedAgents.mail.clientsHistory') })
  }
  if (teamId && (enableAll || canAdd)) {
    items.push({ id: 'add-team', kind: 'submit', form: 'teams', disabled: expand.isPending
      || (chooseMail && (choices.isPending || choices.isError || choices.isFetching)),
    label: credential.allTeams ? t('pairedAgents.approveTeamSeparately', { team })
      : enableAll ? t('pairedAgents.enableAllTeams') : t('pairedAgents.addTeam', { team }),
    run: values => {
      const selections = chooseMail ? choices.data?.filter((_, i) => values[field(i)] === 'true')
        .map(box => box.selectionToken) : undefined
      expand.mutate({ credentialId: credential.id, teamId, mode: enableAll ? 'all' : 'current',
        ...(selections?.length ? { mailboxSelections: selections } : {}) })
    } })
    if (expand.error) items.push({ id: 'add-error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(expand.error, t('pairedAgents.decisionFailed')) })
  }
  if (showMail) {
    items.push({ id: 'current', kind: 'row', label: t('pairedAgents.mail.credentialTitle', { team }) })
    const pending = state(mailboxes, mailFailure)
    if (!teamId) items.push({ id: 'ended', kind: 'row', label: t('pairedAgents.mail.credentialEnded') })
    else if (pending) items.push(...pending.map(item => ({ ...item, id: 'current-' + item.id })))
    else if (!mailboxes.data?.length) items.push({ id: 'no-access', kind: 'row',
      label: t('pairedAgents.mail.credentialNone', { team }) })
    else mailboxes.data.forEach((box, index) => items.push({ id: 'current-' + index, kind: 'row',
      label: box.label, detail: describe(box) }))
    items.push({ id: 'change', kind: 'row', label: t('pairedAgents.mail.credentialChange'),
      detail: t('pairedAgents.mail.retention') })
  }
  return items
}
