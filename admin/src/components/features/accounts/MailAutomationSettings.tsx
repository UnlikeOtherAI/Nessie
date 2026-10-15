import { Link } from 'react-router-dom'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailAutomationSettings as Settings } from '@nessie/schemas'
import { useMailAutomationSettings, useSetMailAutomationSettings } from '../../../facades/accounts/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { MailActionChoice } from './MailActionChoice'

const FolderActions = ({ accountId, initial }: { accountId: string; initial: Settings }) => {
  const { t } = useTranslation('settingsConnections')
  const [settings, setSettings] = useState(initial)
  const write = useSetMailAutomationSettings(accountId)
  return <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); write.mutate(settings) }}>
    <label className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <span className="text-sm font-medium">{t('mailAutomation.default')}</span>
      <MailActionChoice value={settings.defaultAction} inherit={false} label={t('mailAutomation.default')}
        agents={initial.agents} disabled={!initial.canManage || write.isPending}
        onChange={(defaultAction) => { if (defaultAction !== 'inherit') setSettings({ ...settings, defaultAction }) }} />
    </label>
    <div className="divide-y divide-[color:var(--border)]">
      {initial.folders.map((folder) => <label key={folder.id}
        className="grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <span className="min-w-0 break-words text-sm">{folder.name}</span>
        <MailActionChoice value={settings.folderActions[folder.id] ?? (folder.excluded ? 'none' : 'inherit')}
          label={folder.name} agents={initial.agents} disabled={!initial.canManage || write.isPending}
          onChange={(action) => setSettings({ ...settings,
            folderActions: { ...settings.folderActions, [folder.id]: action } })} />
      </label>)}
    </div>
    <p className="text-sm text-[color:var(--tx2)]">{t('mailAutomation.permissionHint')}</p>
    {initial.clientsResponder ? <p className="text-sm text-[color:var(--tx2)]">
      {t('mailAutomation.clientsResponder', { name: initial.clientsResponder.name })}{' '}
      <Link className="text-[color:var(--lnk)] hover:underline" to={initial.clientsResponder.settingsUrl}>
        {t('mailAutomation.manageClients')}
      </Link>
    </p> : null}
    {initial.canManage ? <FormActions>
      <button className="admin-button admin-button-primary min-h-11!" disabled={write.isPending} type="submit">
        {t('mailSync.save')}
      </button>
    </FormActions> : null}
    <FormError>{write.isError ? formErrorMessage(write.error, t('mailSync.saveError')) : null}</FormError>
    <FormSuccess>{write.isSuccess ? t('mailSync.saved') : null}</FormSuccess>
  </form>
}

/** One settings surface from the mailbox, personal accounts and Email addresses. */
export const MailAutomationSettings = ({ accountId }: { accountId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const teamId = useAuthSession().me?.context.teamId
  const query = useMailAutomationSettings(accountId)
  return <Section title={t('mailAutomation.title')} description={t('mailAutomation.description')}>
    <QueryState query={query} loadingLabel={t('accountPage.loading')} errorLabel={t('accountPage.loadError')}>
      {() => query.data ? <FolderActions key={`${accountId}:${teamId}`} accountId={accountId} initial={query.data} /> : null}
    </QueryState>
  </Section>
}
