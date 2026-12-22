import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useInferenceHosts } from '../../../components/features/local-inference/useInferenceHosts'
import { AdminContent, useAdminList } from './AdminContent'

export function LocalModels({ executorId, hostId, empty, ...screen }: AdminPublisher & AdminScreen & {
  executorId?: string; hostId?: string; empty?: string
}) {
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const navigate = useOpenRoute()
  const { t, hosts, action, capacity, actionError, setActionError, revokeTarget, setRevokeTarget,
    hostCopy, hostName, availabilityLabel, performHostAction, visibleHosts } = useInferenceHosts({ executorId, hostId })
  const items = [...screen.items]
  if (!executorId && !hostId) items.push({ id: 'local', kind: 'row', label: t('localOllama.title'),
    detail: t('localOllama.description') }, { id: 'computers', kind: 'button', label: t('localOllama.pairedExecutors'),
      run: () => void navigate('/admin/computers') })
  const pending = state(hosts, t('localInference.host.loadFailed'), 'local-')
  if (pending) items.push(...pending)
  else if (!visibleHosts.length) items.push({ id: 'local-empty', kind: 'empty', label: empty ?? t('localOllama.notConnected') })
  else visibleHosts.forEach((host, index) => {
    const id = 'host-' + index
    const paused = host.resource?.paused ?? host.paused
    const revoked = host.status === 'revoked'
    items.push({ id, kind: 'row', label: [hostName(host), availabilityLabel(host)].filter(Boolean).join(' · '),
      detail: hostCopy(host) })
    if (!executorId && host.transport === 'executor' && host.executorId) {
      items.push({ id: id + '-computer', kind: 'button', label: t('localInference.openComputer'),
        run: () => void navigate('/admin/computers/' + host.executorId) })
    }
    if (!revoked) items.push({ id: id + '-pause', kind: 'button',
      label: t(paused ? 'localInference.host.resume' : 'localInference.host.pause'),
      disabled: action.isPending || host.resource?.healthReason === 'termination_uncertain',
      run: () => performHostAction(host.id, paused ? 'resume' : 'pause') })
    items.push({ id: id + '-revoke', kind: 'button', disabled: action.isPending || revoked, danger: true,
      label: t('localInference.host.disconnect'), run: () => setRevokeTarget(host) })
    if (host.resource) {
      const choices = Array.from({ length: 16 }, (_, i) => ({ id: String(i + 1), label: String(i + 1), run: () => {
        setActionError(null)
        capacity.mutate({ hostId: host.id, capacity: i + 1 }, {
          onError: () => setActionError(t('localInference.host.capacityFailed')),
        })
      } }))
      items.push({ id: id + '-capacity', kind: 'row', label: t('localInference.requestsAtOnce'),
        detail: t('localInference.host.sharedCapacity'), meta: String(host.resource.capacity),
        choices: capacity.isPending ? undefined : choices })
    }
  })
  const target = visibleHosts.find(host => host.id === revokeTarget?.id && host.status !== 'revoked')
  let sheet = screen.sheet
  if (target) {
    const close = () => { if (!action.isPending) setRevokeTarget(null) }
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice',
      label: t('localInference.host.disconnectBody'), tone: 'warning' }]
    if (actionError) body.push({ id: 'failure', kind: 'notice', label: actionError, tone: 'danger' })
    body.push({ id: 'confirm', kind: 'button', label: t('localInference.host.disconnect'),
      disabled: action.isPending, danger: true,
        run: () => performHostAction(target.id, 'revoke', () => setRevokeTarget(null)) },
    { id: 'cancel', kind: 'button', label: common('cancel'), disabled: action.isPending, run: close })
    sheet = { title: t('localInference.host.disconnectTitle'), items: body, close }
  } else if (actionError) items.push({ id: 'local-error', kind: 'notice', label: actionError, tone: 'danger' })
  return <AdminContent {...screen} items={items} sheet={sheet} />
}
