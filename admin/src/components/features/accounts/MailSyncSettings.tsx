import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailSyncSettings as Settings } from '@nessie/schemas'
import { useMailSyncSettings, useSetMailSyncSettings } from '../../../facades/accounts/hooks'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'

const PollIntervalForm = ({ accountId, settings }: { accountId: string; settings: Settings }) => {
  const { t } = useTranslation('settingsConnections')
  const [value, setValue] = useState(settings.pollIntervalMinutes?.toString() ?? '')
  const write = useSetMailSyncSettings(accountId)
  if (!settings.canManage) return (
    <p className="text-sm text-[color:var(--tx2)]">
      {t('mailSync.everyMinutes', { minutes: settings.pollIntervalMinutes ?? 10 })}
    </p>
  )
  return (
    <form className="grid max-w-md gap-3" onSubmit={(event) => {
      event.preventDefault()
      write.mutate(value === '' ? null : Number(value))
    }}>
      <label className="grid gap-1 text-sm">
        <span>{t('mailSync.interval')}</span>
        <input className="admin-input min-h-11!" max={1440} min={1} type="number" step={1}
          placeholder="10" value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <p className="text-sm text-[color:var(--tx2)]">{t('mailSync.defaultHint')}</p>
      <FormActions>
        <button className="admin-button admin-button-primary min-h-11!" disabled={write.isPending} type="submit">
          {t('mailSync.save')}
        </button>
      </FormActions>
      <FormError>{write.isError ? t('mailSync.saveError') : null}</FormError>
      <FormSuccess>{write.isSuccess ? t('mailSync.saved') : null}</FormSuccess>
    </form>
  )
}

/** Shared by personal Google/accounts and the selected team's email-address page. */
export const MailSyncSettings = ({ accountId }: { accountId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const query = useMailSyncSettings(accountId)
  return (
    <Section title={t('mailSync.title')} description={t('mailSync.description')}>
      <QueryState query={query} loadingLabel={t('accountPage.loading')} errorLabel={t('accountPage.loadError')}>
        {() => query.data ? <PollIntervalForm key={accountId} accountId={accountId}
          settings={query.data} /> : null}
      </QueryState>
    </Section>
  )
}
