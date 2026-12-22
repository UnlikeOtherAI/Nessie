import { Link } from 'react-router-dom'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailAutomationAction, MailAutomationSettings as Settings } from '@nessie/schemas'
import { Icon } from '../../primitives/icons'
import { useMailAutomationSettings, useSetMailAutomationSettings } from '../../../facades/accounts/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { MailActionChoice } from './MailActionChoice'

type Folder = Settings['folders'][number]
type Routing = Pick<Settings, 'defaultAction' | 'folderActions' | 'inboxAgentIds'>
const routingOf = ({ defaultAction, folderActions, inboxAgentIds }: Settings): Routing => ({
  defaultAction, folderActions, inboxAgentIds,
})
const rowClass = 'grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]'

type ReaderStateValue = NonNullable<Settings['readerStates']>[string]

const ReaderState = ({ state, id }: { state: ReaderStateValue | undefined; id?: string }) => {
  const { t: triggerText } = useTranslation('triggers')
  if (!state || state.status === 'active') return null
  const reason = state.status === 'removed' ? triggerText('detail.ticketTriggerRemoved')
    : state.status === 'needs_reauthorization' ? triggerText('status.needsReauthorization')
      : triggerText(`status.${state.status}`)
  return <span id={id} className="inline-flex items-center gap-1.5 text-[color:var(--danger-text)]">
    <Icon name="x" size="sm" />
    {state.triggerId ? <Link to={triggerUrl(state.triggerId)} className="underline">{reason}</Link> : reason}
  </span>
}

/** What a folder does when nobody chose for it: follow the whole mailbox, or — Junk, Sent, Trash — nothing. */
export const folderDefault = (folder: Folder): MailAutomationAction => folder.excluded ? 'none' : 'inherit'

/**
 * The whole mailbox's reader, then only the folders that differ from it. Each
 * choice saves when it is made; choosing a folder's default again removes it.
 */
export function useMailRouting(accountId: string, settings: Settings) {
  const write = useSetMailAutomationSettings(accountId)
  // Folders picked with Add before their first choice saves them.
  const [added, setAdded] = useState<string[]>([])
  // What the person chose, drawn at once; a refused save draws back what the server holds.
  const [routing, setRouting] = useState<Routing>(() => routingOf(settings))
  const autosave = useAutosave<Routing>((next) => write.mutateAsync({ ...settings, ...next }),
    () => setRouting(routingOf(settings)))
  const shown = { ...settings, ...routing }
  const disabled = !settings.canManage
  const save = (defaultAction: Settings['defaultAction'], folderActions: Settings['folderActions']) => {
    const next = { ...routing, defaultAction, folderActions }
    setRouting(next)
    autosave.save(next)
  }
  const inbox = shown.folders.find(folder => folder.inbox ?? folder.id.toUpperCase() === 'INBOX')
  const inboxAction = inbox ? shown.folderActions[inbox.id] : undefined
  const inboxOverride = inboxAction !== undefined && inboxAction !== 'inherit'
  const selected = shown.inboxAgentIds ?? []
  const listedReaders = [...settings.agents, ...selected.flatMap(id => {
    const state = settings.readerStates?.[id]
    return state && !settings.agents.some(agent => agent.id === id) ? [{ id, name: state.name }] : []
  })]
  const listed = shown.folders.filter(folder => folder.id in shown.folderActions || added.includes(folder.id))
  const unlisted = shown.folders.filter(folder => !listed.includes(folder))
  const chooseFolder = (folder: Folder, action: MailAutomationAction) => {
    setAdded(current => current.filter(id => id !== folder.id))
    const saved = folder.id in shown.folderActions
    if (action === folderDefault(folder)) {
      if (saved) save(shown.defaultAction, Object.fromEntries(Object.entries(shown.folderActions)
        .filter(([id]) => id !== folder.id)))
    } else if (shown.folderActions[folder.id] !== action) {
      save(shown.defaultAction, { ...shown.folderActions, [folder.id]: action })
    }
  }
  const toggleReader = (agentId: string) => {
    const checked = selected.includes(agentId)
    if (disabled || inboxOverride || (!checked && selected.length >= 20)) return
    const next = { ...routing, inboxAgentIds: checked
      ? selected.filter(id => id !== agentId) : [...selected, agentId] }
    setRouting(next)
    autosave.save(next)
  }
  return { shown, disabled, save, inbox, inboxOverride, selected, listedReaders, listed, unlisted, chooseFolder,
    toggleReader, setAdded, autosave }
}

const FolderActions = ({ accountId, settings }: { accountId: string; settings: Settings }) => {
  const { t } = useTranslation('settingsConnections')
  const readerStatePrefix = useId()
  const addMenu = useContextMenu()
  const addAnchor = useRef<HTMLButtonElement>(null)
  const { shown, disabled, save, inbox, inboxOverride, selected, listedReaders, listed, unlisted, chooseFolder,
    toggleReader, setAdded, autosave } = useMailRouting(accountId, settings)
  return <div className="grid gap-2">
    <div className={rowClass}>
      <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <ReaderState state={settings.readerStates?.[shown.defaultAction]} />
        {t('mailAutomation.default')}
      </span>
      <MailActionChoice value={shown.defaultAction} inherit={false} label={t('mailAutomation.default')}
        agents={settings.agents} disabled={disabled}
        onChange={(defaultAction) => {
          if (defaultAction !== 'inherit' && defaultAction !== shown.defaultAction) save(defaultAction, shown.folderActions)
        }} />
    </div>
    {inbox && listedReaders.length
      ? <fieldset className="grid gap-2 py-3" disabled={disabled || inboxOverride}>
      <legend className="text-sm font-medium">{t('mailAutomation.inboxReaders')}</legend>
      {inboxOverride ? <p className="text-sm text-[color:var(--tx2)]">{t('mailAutomation.inboxOverride')}</p> : null}
      {listedReaders.map(agent => {
        const checked = selected.includes(agent.id)
        const state = checked ? settings.readerStates?.[agent.id] : undefined
        const stateId = state && state.status !== 'active' ? `${readerStatePrefix}-${agent.id}` : undefined
        return <div className="flex flex-wrap items-center gap-2 text-sm" key={agent.id}>
          <ReaderState state={state} id={stateId} />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 20}
              aria-describedby={stateId}
              onChange={() => {
                toggleReader(agent.id)
              }} />
            {agent.name}
          </label>
        </div>
      })}
    </fieldset> : null}
    {listed.length ? <div className="divide-y divide-[color:var(--sep)] border-t border-[color:var(--sep)]">
      {listed.map((folder) => <div className={rowClass} key={folder.id}>
        <span className="flex min-w-0 flex-wrap items-center gap-2 break-words text-sm">
          <ReaderState state={settings.readerStates?.[shown.folderActions[folder.id] ?? 'none']} />
          {folder.name}
        </span>
        <MailActionChoice value={shown.folderActions[folder.id] ?? folderDefault(folder)}
          label={folder.name} agents={settings.agents} disabled={disabled}
          onChange={(action) => chooseFolder(folder, action)} />
      </div>)}
    </div> : null}
    {settings.canManage && unlisted.length ? <div className={rowClass}>
      <span className="text-sm text-[color:var(--tx2)]">{t('mailAutomation.differentForFolder')}</span>
      <button aria-expanded={Boolean(addMenu.anchor)} aria-haspopup="menu" ref={addAnchor}
        className="admin-button admin-button-secondary min-h-11! justify-self-start sm:justify-self-end"
        onClick={(event) => addMenu.openFor(event.currentTarget)} type="button">
        {t('mailAutomation.add')}
      </button>
      <ContextMenu anchor={addMenu.anchor} label={t('mailAutomation.differentForFolder')} onClose={addMenu.close}
        items={unlisted.map((folder) => ({ kind: 'item', id: folder.id, label: folder.name,
          onSelect: () => setAdded(current => [...current, folder.id]) }))}
        placement="bottom-end" returnFocusRef={addAnchor} />
    </div> : null}
    <p className="text-sm text-[color:var(--tx2)]">{t('mailAutomation.permissionHint')}</p>
    {settings.clientsResponder ? <p className="text-sm text-[color:var(--tx2)]">
      {t('mailAutomation.clientsResponder', { name: settings.clientsResponder.name })}{' '}
      <Link className="text-[color:var(--lnk)] hover:underline" to={settings.clientsResponder.settingsUrl}>
        {t('mailAutomation.manageClients')}
      </Link>
    </p> : null}
    <SaveStatus error={formErrorMessage(autosave.error, t('mailSync.saveError'))} onRetry={autosave.retry}
      state={autosave.state} />
  </div>
}

/** One settings surface from the mailbox, personal accounts and Email addresses. */
export const MailAutomationSettings = ({ accountId }: { accountId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const teamId = useAuthSession().me?.context.teamId
  const query = useMailAutomationSettings(accountId)
  return <Section title={t('mailAutomation.title')} description={t('mailAutomation.description')}>
    <QueryState query={query} loadingLabel={t('accountPage.loading')} errorLabel={t('accountPage.loadError')}>
      {() => query.data ? <FolderActions key={`${accountId}:${teamId}`} accountId={accountId}
        settings={query.data} /> : null}
    </QueryState>
  </Section>
}
