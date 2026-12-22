import { CHATGPT_MANAGE_USAGE_URL } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalInferenceHost } from '../../../facades/local-inference/hooks'
import { useModelSubscriptionProviders } from '../../../facades/subscriptions/hooks'
import type { AdminItem, AdminScreen } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { COMPUTERS_PATH, computerPath } from '../../../navigation/computers'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useConnectionModel } from '../../../components/features/local-inference/PersonalConnectionModel'
import { useInferenceHosts } from '../../../components/features/local-inference/useInferenceHosts'
import { LinkPlan } from './AccountPlan'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

export function PersonalPlans({ accounts, ...frame }: AccountFrame & { accounts: AdminItem[] }) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const providers = useModelSubscriptionProviders()
  const [linking, link] = useState<string>()
  const entries = providers.data?.available ? providers.data.providers : []
  const provider = entries.find(row => row.key === linking)
  const plan = useHostItems({ role: 'chatgpt' })
  const local = useHostItems({ role: 'local_weights' })
  const items: AdminItem[] = [...frame.items, { id: 'plans', kind: 'row',
    label: t('subscription.title'), detail: t('subscription.description') }]
  const pending = state(providers, t('subscription.loadError'), 'plans-')
  if (pending) items.push(...pending)
  else if (!providers.data?.available) items.push({ id: 'unavailable', kind: 'empty',
    label: t('subscription.notAvailable'), detail: t('subscription.vaultNotice') })
  else if (!accounts.length) items.push({ id: 'none', kind: 'empty',
    label: t('subscription.noneTitle'), detail: t('subscription.noneBody') })
  items.push(...accounts)
  for (const row of entries) items.push({ id: 'link-' + row.key, kind: 'button', primary: !accounts.length,
    label: t('subscription.linkProvider', { provider: row.displayName }), run: () => link(row.key) })
  items.push(...plan.items, ...local.items)
  if (provider) return <LinkPlan {...frame} items={items} provider={provider} onClose={() => link(undefined)} />
  if (plan.model) return <Model {...frame} items={items} host={plan.model} close={plan.close} />
  return <AdminContent {...frame} items={items} sheet={plan.sheet ?? local.sheet} />
}

type Options = Parameters<typeof useInferenceHosts>[0]

export function useHostItems(options: Options) {
  const { t, hosts, action, capacity, actionError, setActionError, revokeTarget, setRevokeTarget, sourceWords,
    computerName, cliValues, hostCopy, hostName, availabilityLabel, performHostAction, visibleHosts } =
    useInferenceHosts(options)
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const { state } = useAdminList()
  const [advanced, expand] = useState<string>()
  const [selected, choose] = useState<string>()
  const close = () => choose(undefined)
  const personal = options.role === 'chatgpt'
  const prefix = sourceWords + '-'
  const items: AdminItem[] = []
  let sheet: AdminScreen['sheet']
  const unavailable = personal && hosts.data?.chatgptAvailable === false
  if (personal) items.push({ id: prefix + 'title', kind: 'row', label: t('localInference.chatgpt.title'),
    detail: hosts.data ? t(unavailable ? 'localInference.chatgpt.unavailableHere'
      : 'localInference.personalPlanDisclosure') : undefined })
  else if (!options.executorId && options.role === 'local_weights') items.push(
    { id: prefix + 'title', kind: 'row', label: t('localOllama.title'), detail: t('localOllama.description') },
    { id: prefix + 'computers', kind: 'row', label: t('localOllama.pairedExecutors'), run: () => void open(COMPUTERS_PATH) })
  const pending = state(hosts, t(sourceWords + '.loadFailed'), prefix)
  const error: AdminItem[] = actionError ? [{ id: prefix + 'failed', kind: 'notice', tone: 'danger', label: actionError }] : []
  const target = visibleHosts.find(row => row.id === revokeTarget?.id && row.status !== 'revoked')
  if (!target) items.push(...error)
  if (pending) items.push(...pending)
  else if (!visibleHosts.length && !unavailable) {
    if (personal) items.push({ id: prefix + 'empty', kind: 'row', label: t('localInference.chatgpt.setup'),
      detail: options.executorId ? undefined : t('localInference.openComputer'),
      run: options.executorId ? undefined : () => void open(COMPUTERS_PATH) })
    else if (!options.executorId) items.push({ id: prefix + 'empty', kind: 'empty', label: t('localOllama.notConnected') })
  } else if (!unavailable) for (const host of visibleHosts) {
    const id = prefix + host.id
    const paused = host.resource?.paused ?? host.paused
    const next = paused ? 'resume' : 'pause'
    const values = cliValues(host)
    const executor = !options.executorId && host.transport === 'executor' && host.executorId
    items.push({ id, kind: 'row', label: hostName(host) ?? availabilityLabel(host),
      meta: hostName(host) ? availabilityLabel(host) : undefined,
      detail: [hostCopy(host), personal && computerName(host)].filter(Boolean).join('\n'),
      run: executor ? () => void open(computerPath(executor)) : undefined })
    if (personal) items.push({ id: id + '-usage', kind: 'row', label: t('localInference.manageChatgptUsage'),
      detail: t('localInference.usingChatgptPlan'), run: () => void openExternalUrl(CHATGPT_MANAGE_USAGE_URL) })
    if (host.status === 'revoked') continue
    if (personal) items.push({ id: id + '-model', kind: 'row', label: t('localInference.chatgpt.model'),
      detail: host.modelChoice?.displayName ?? t('localInference.chatgpt.chooseModel'), run: () => choose(host.id) })
    items.push({ id: id + '-control', kind: 'button', label: t(sourceWords + '.' + next, values),
      disabled: action.isPending || host.resource?.healthReason === 'termination_uncertain',
      run: () => performHostAction(host.id, next) },
    { id: id + '-disconnect', kind: 'button', label: t(sourceWords + '.disconnect', values),
      danger: true, disabled: action.isPending, run: () => { setActionError(null); setRevokeTarget(host) } })
    if (!host.resource) continue
    items.push({ id: id + '-advanced', kind: 'row', label: t('localInference.advanced'),
      run: () => expand(advanced === id ? undefined : id) })
    if (advanced === id) {
      if (!personal) items.push({ id: id + '-help', kind: 'notice', label: t(sourceWords + '.sharedCapacity', values) })
      items.push(capacity.isPending ? { id: id + '-capacity', kind: 'loading' }
        : { id: id + '-capacity', kind: 'select', selected: String(host.resource.capacity),
          label: t('localInference.requestsAtOnce'), choices: Array.from({ length: 16 }, (_, i) => ({
            id: String(i + 1), label: String(i + 1), run: () => {
              setActionError(null)
              capacity.mutate({ hostId: host.id, capacity: i + 1 }, {
                onError: () => setActionError(t(sourceWords + '.capacityFailed')),
              })
            },
          })) })
    }
  }
  if (target && !unavailable) {
    const values = cliValues(target)
    const dismiss = () => { if (!action.isPending) setRevokeTarget(null) }
    sheet = { title: t(sourceWords + '.disconnectTitle', values), close: dismiss, items: [
      { id: 'body', kind: 'notice', label: t(sourceWords + '.disconnectBody', values) }, ...error,
      { id: 'disconnect', kind: 'button', danger: true, label: t(sourceWords + '.disconnect', values),
        disabled: action.isPending, run: () => performHostAction(target.id, 'revoke', () => setRevokeTarget(null)) },
      { id: 'cancel', kind: 'button', label: common('cancel'), disabled: action.isPending, run: dismiss },
    ] }
  }
  const model = unavailable ? undefined : visibleHosts.find(host => host.id === selected && host.status !== 'revoked')
  return { items, sheet, model, close, hostCount: visibleHosts.length }
}

export function Model({ host, close, ...frame }: AccountFrame & { host: LocalInferenceHost; close: () => void }) {
  const { t, update, error, choice, valueOf, selected, offered, disabled, select } = useConnectionModel(host)
  const { t: common } = useTranslation('common')
  const title = t('localInference.chatgpt.model')
  const items: AdminItem[] = [{ id: 'help', kind: 'notice', label: t('localInference.chatgpt.modelHelp') }]
  if (choice && !offered) items.push({ id: 'unavailable', kind: 'notice', tone: 'warning',
    label: t('localInference.chatgpt.modelUnavailable', { model: choice.displayName }) })
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  if (update.isPending) items.push({ id: 'saving', kind: 'loading', label: t('localInference.chatgpt.modelSaving') })
  else if (disabled) items.push({ id: 'model', kind: 'row', label: choice?.displayName ?? t('localInference.personalPlanUnavailable') })
  else items.push({ id: 'model', kind: 'select', selected, label: t('localInference.chatgpt.chooseModel'),
    choices: host.models.map(row => ({ id: valueOf(row), label: row.displayName ?? row.name,
      run: () => select(valueOf(row)) })) })
  items.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} sheet={{ title, items, close }} />
}
