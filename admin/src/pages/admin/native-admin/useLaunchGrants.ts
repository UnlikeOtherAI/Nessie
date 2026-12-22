import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useProgramT3LaunchGrants } from '../../../facades/agent-access/t3-launch-grants'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useAdminList } from './AdminContent'

export function useLaunchGrants(credentialId: string, teamId?: string): AdminItem[] {
  const { t } = useTranslation('settings')
  const { choices, approve, revoke } = useProgramT3LaunchGrants(credentialId, teamId)
  const [route, setRoute] = useState('')
  const [agent, setAgent] = useState('')
  const { state } = useAdminList()
  if (!teamId) return []
  const failed = t('pairedAgents.t3Launch.failed')
  const items: AdminItem[] = [{ id: 'launch', kind: 'row', label: t('pairedAgents.t3Launch.title'),
    detail: t('pairedAgents.t3Launch.description') }]
  const pending = state(choices, failed)
  if (pending || !choices.data) return items.concat(pending ?? [])
  const { environments, sponsors, grants } = choices.data
  const busy = approve.isPending || revoke.isPending
  const unavailable = t('pairedAgents.t3Launch.unavailable')
  for (const grant of grants) {
    items.push({ id: 'grant-' + grant.id, kind: 'row',
      label: environments.find(row => row.environmentId === grant.environmentId)?.label ?? unavailable,
      detail: sponsors.find(row => row.id === grant.agentId)?.name ?? unavailable,
      choices: busy ? [] : [{ id: 'remove', label: t('pairedAgents.t3Launch.revoke'), danger: true,
        run: () => { approve.reset(); revoke.mutate(grant.id) } }] })
  }
  if (environments.length && sponsors.length) {
    const environment = environments.find(row => row.routeKey === route)
    const sponsor = sponsors.find(row => row.id === agent)
    items.push({
      id: 'environment', kind: 'select', label: t('pairedAgents.t3Launch.environment'),
      selected: String(environments.findIndex(row => row === environment)),
      choices: [{ id: '-1', label: t('pairedAgents.t3Launch.chooseEnvironment'), run: () => setRoute('') },
        ...environments.map((row, index) => ({ id: String(index), label: row.label,
          run: () => setRoute(row.routeKey) }))],
    }, {
      id: 'sponsor', kind: 'select', label: t('pairedAgents.t3Launch.sponsor'),
      selected: String(sponsors.findIndex(row => row === sponsor)),
      choices: [{ id: '-1', label: t('pairedAgents.t3Launch.chooseSponsor'), run: () => setAgent('') },
        ...sponsors.map((row, index) => ({ id: String(index), label: row.name, run: () => setAgent(row.id) }))],
    }, {
      id: 'approve', kind: 'button', label: t('pairedAgents.t3Launch.approve'),
      disabled: busy || !environment || !sponsor, run: () => {
        if (!environment || !sponsor) return
        revoke.reset()
        approve.mutate({
          routeKey: environment.routeKey, environmentId: environment.environmentId, agentId: sponsor.id,
        })
      },
    })
  } else items.push({ kind: 'row', id: 'none-eligible', label: t('pairedAgents.t3Launch.empty') })
  const error = approve.error ?? revoke.error
  if (error) items.push({ id: 'grant-error', kind: 'notice', tone: 'danger', label: formErrorMessage(error, failed) })
  return items
}
