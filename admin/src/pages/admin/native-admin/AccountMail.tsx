import type { MailAutomationAction, MailAutomationSettings, MailSyncSettings } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useMailAutomationSettings, useMailSyncSettings } from '../../../facades/accounts/hooks'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { folderDefault, useMailRouting } from '../../../components/features/accounts/MailAutomationSettings'
import { usePollInterval } from '../../../components/features/accounts/MailSyncSettings'
import { AdminContent, useAdminList } from './AdminContent'

type Frame = AdminScreen & AdminPublisher & { accountId: string }

function useSaveFeedback() {
  const { t: common } = useTranslation('common')
  const { t: connections } = useTranslation('settingsConnections')
  return ({ state, retry, error }: Pick<
    ReturnType<typeof usePollInterval>['autosave'], 'state' | 'error' | 'retry'
  >): AdminItem[] => {
    if (state === 'failed') return [
      { id: 'failure', kind: 'notice', tone: 'danger', label: formErrorMessage(error, connections('mailSync.saveError')) },
      { id: 'retry', kind: 'button', label: common('autosave.retry'), run: retry },
    ]
    return state === 'idle' ? [] : [{ id: 'saving', kind: 'notice', label: common(`autosave.${state}`) }]
  }
}

export function AccountSync(frame: Frame) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const query = useMailSyncSettings(frame.accountId)
  const pending = state(query, t('accountPage.loadError'))
  if (!query.data || pending) return <AdminContent {...frame} items={pending ?? []} />
  return <Interval {...frame} settings={query.data} />
}

function Interval({ accountId, settings, ...frame }: Frame & { settings: MailSyncSettings }) {
  const { t } = useTranslation('settingsConnections')
  const feedback = useSaveFeedback()
  const { value, setValue, autosave, held } = usePollInterval(accountId, settings)
  const items: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('mailSync.description') }]
  if (!settings.canManage) items.push({ id: 'every', kind: 'row',
    label: t('mailSync.everyMinutes', { minutes: settings.pollIntervalMinutes ?? 10 }) })
  else {
    items.push({ id: 'minutes', form: 'sync', kind: 'field', value, label: t('mailSync.interval'), placeholder: '10',
      detail: held ? undefined : t('mailSync.defaultHint'), error: held ? t('mailSync.defaultHint') : undefined,
      run: values => { setValue(values.minutes!); autosave.saveAfterRest({ value: values.minutes! }) } })
    if (!held) items.push(...feedback(autosave))
  }
  return <AdminContent {...frame} items={items} />
}

export function AccountAutomation(frame: Frame) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const query = useMailAutomationSettings(frame.accountId)
  const pending = state(query, t('accountPage.loadError'))
  if (!query.data || pending) return <AdminContent {...frame} items={pending ?? []} />
  return <Routing {...frame} settings={query.data} />
}

function Routing({ settings, accountId, ...frame }: Frame & { settings: MailAutomationSettings }) {
  const { t } = useTranslation('settingsConnections')
  const { t: triggers } = useTranslation('triggers')
  const open = useOpenRoute()
  const feedback = useSaveFeedback()
  const { shown, disabled, save, inbox, inboxOverride, selected, listedReaders, listed, unlisted, chooseFolder,
    toggleReader, setAdded, autosave } = useMailRouting(accountId, settings)
  const items: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('mailAutomation.description') }]
  const reader = (key: string, choice: string) => {
    const status = settings.readerStates?.[choice]
    if (!status || status.status === 'active') return
    const id = status.triggerId
    const label = status.status === 'removed' ? triggers('detail.ticketTriggerRemoved')
      : status.status === 'needs_reauthorization' ? triggers('status.needsReauthorization')
        : triggers(`status.${status.status}`)
    items.push({ id: 'state-' + key, kind: 'row', label, danger: true, run: id ? () => void open(triggerUrl(id)) : undefined })
  }
  const picker = (id: string, label: string, selected: string, choose: (action: MailAutomationAction) => void) => {
    const options = [...(id === 'default' ? [] : [{ id: 'inherit', name: t('mailAutomation.inherit') }]),
      { id: 'none', name: t('mailAutomation.none') }, ...settings.agents]
    const active = options.find(item => item.id === selected)
    const detail = active?.name ?? settings.readerStates?.[selected]?.name ?? t('mailAutomation.none')
    if (disabled) items.push({ kind: 'row', id, label, detail })
    else items.push({ id, label, kind: 'select', selected, choices: [
      ...(!active ? [{ id: selected, label: detail, run: () => undefined }] : []),
      ...options.map(option => ({ id: option.id, label: option.name, run: () => choose(option.id) })),
    ] })
    reader(id, selected)
  }
  picker('default', t('mailAutomation.default'), shown.defaultAction, action => {
    if (action !== 'inherit' && action !== shown.defaultAction) save(action, shown.folderActions)
  })
  if (inbox && listedReaders.length) {
    items.push({ id: 'readers', kind: 'row', label: t('mailAutomation.inboxReaders'),
      detail: inboxOverride ? t('mailAutomation.inboxOverride') : undefined })
    for (const agent of listedReaders) {
      const checked = selected.includes(agent.id)
      items.push({ id: agent.id, kind: 'switchRow', label: agent.name, checked,
        run: disabled || inboxOverride || (!checked && selected.length >= 20)
          ? undefined : () => toggleReader(agent.id) })
      if (checked) reader(agent.id, agent.id)
    }
  }
  for (const folder of listed) picker('folder-' + folder.id, folder.name,
    shown.folderActions[folder.id] ?? folderDefault(folder), action => chooseFolder(folder, action))
  if (!disabled && unlisted.length) items.push({ id: 'add', kind: 'select',
    label: t('mailAutomation.differentForFolder'), selected: '',
    choices: [{ id: '', label: t('mailAutomation.add'), run: () => undefined }, ...unlisted.map(folder => ({
      id: folder.id, label: folder.name, run: () => setAdded(current => [...current, folder.id]),
    }))] })
  items.push({ id: 'hint', kind: 'notice', label: t('mailAutomation.permissionHint') })
  const responder = settings.clientsResponder
  if (responder) items.push({ id: 'responder', kind: 'row', label: t('mailAutomation.manageClients'),
    detail: t('mailAutomation.clientsResponder', { name: responder.name }), run: () => void open(responder.settingsUrl) })
  items.push(...feedback(autosave))
  return <AdminContent {...frame} items={items} />
}
