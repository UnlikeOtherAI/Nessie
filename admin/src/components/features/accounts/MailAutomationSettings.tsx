import { Link } from 'react-router-dom'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailAutomationAction, MailAutomationSettings as Settings } from '@nessie/schemas'
import { useMailAutomationSettings, useSetMailAutomationSettings } from '../../../facades/accounts/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { MailActionChoice } from './MailActionChoice'

type Folder = Settings['folders'][number]
type Routing = Pick<Settings, 'defaultAction' | 'folderActions' | 'inboxAgentIds'>
const routingOf = ({ defaultAction, folderActions, inboxAgentIds }: Settings): Routing => ({
  defaultAction, folderActions, inboxAgentIds,
})
const rowClass = 'grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]'

/** What a folder does when nobody chose for it: follow the whole mailbox, or — Junk, Sent, Trash — nothing. */
const folderDefault = (folder: Folder): MailAutomationAction => folder.excluded ? 'none' : 'inherit'

/**
 * The whole mailbox's reader, then only the folders that differ from it. Each
 * choice saves when it is made; choosing a folder's default again removes it.
 */
const FolderActions = ({ accountId, settings }: { accountId: string; settings: Settings }) => {
  const { t } = useTranslation('settingsConnections')
  const write = useSetMailAutomationSettings(accountId)
  const addMenu = useContextMenu()
  const addAnchor = useRef<HTMLButtonElement>(null)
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
  return <div className="grid gap-2">
    <div className={rowClass}>
      <span className="text-sm font-medium">{t('mailAutomation.default')}</span>
      <MailActionChoice value={shown.defaultAction} inherit={false} label={t('mailAutomation.default')}
        agents={settings.agents} disabled={disabled}
        onChange={(defaultAction) => {
          if (defaultAction !== 'inherit' && defaultAction !== shown.defaultAction) save(defaultAction, shown.folderActions)
        }} />
    </div>
    {inbox && settings.agents.length
      ? <fieldset className="grid gap-2 py-3" disabled={disabled || inboxOverride}>
      <legend className="text-sm font-medium">{t('mailAutomation.inboxReaders')}</legend>
      {inboxOverride ? <p className="text-sm text-[color:var(--tx2)]">{t('mailAutomation.inboxOverride')}</p> : null}
      {settings.agents.map(agent => {
        const selected = shown.inboxAgentIds ?? []
        const checked = selected.includes(agent.id)
        return <label className="flex items-center gap-2 text-sm" key={agent.id}>
          <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 20}
            onChange={() => {
              const next = { ...routing, inboxAgentIds: checked
                ? selected.filter(id => id !== agent.id) : [...selected, agent.id] }
              setRouting(next)
              autosave.save(next)
            }} />
          {agent.name}
        </label>
      })}
    </fieldset> : null}
    {listed.length ? <div className="divide-y divide-[color:var(--sep)] border-t border-[color:var(--sep)]">
      {listed.map((folder) => <div className={rowClass} key={folder.id}>
        <span className="min-w-0 break-words text-sm">{folder.name}</span>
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
      {() => query.data ? <FolderActions key={`${accountId}:${teamId}`} accountId={accountId} settings={query.data} /> : null}
    </QueryState>
  </Section>
}
