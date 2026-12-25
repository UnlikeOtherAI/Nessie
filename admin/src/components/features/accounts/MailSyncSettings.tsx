import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MailSyncSettings as Settings } from '@nessie/schemas'
import { useMailSyncSettings, useSetMailSyncSettings } from '../../../facades/accounts/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'

/** A typed interval the route would refuse waits, with its rule in red, until it holds. */
class IntervalHeld extends Error {}
const intervalOf = (value: string): number | null | undefined => {
  if (value.trim() === '') return null
  const minutes = Number(value)
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : undefined
}

/** The interval saves when the person leaves the field, presses Enter or stops typing. */
export function usePollInterval(accountId: string, settings: Settings) {
  const [value, setValue] = useState(settings.pollIntervalMinutes?.toString() ?? '')
  const write = useSetMailSyncSettings(accountId)
  const autosave = useAutosave<{ value: string }>(async ({ value: typed }) => {
    const minutes = intervalOf(typed)
    if (minutes === undefined) throw new IntervalHeld()
    if (minutes === (settings.pollIntervalMinutes ?? null)) return
    await write.mutateAsync(minutes)
  }, (_patch, error) => {
    if (!(error instanceof IntervalHeld)) setValue(settings.pollIntervalMinutes?.toString() ?? '')
  })
  return { value, setValue, autosave, held: intervalOf(value) === undefined }
}

const PollIntervalField = ({ accountId, settings }: { accountId: string; settings: Settings }) => {
  const { t } = useTranslation('settingsConnections')
  const { value, setValue, autosave, held } = usePollInterval(accountId, settings)
  if (!settings.canManage) return (
    <p className="text-sm text-[color:var(--tx2)]">
      {t('mailSync.everyMinutes', { minutes: settings.pollIntervalMinutes ?? 10 })}
    </p>
  )
  return (
    <div className="grid max-w-md gap-2">
      <label className="grid gap-1 text-sm">
        <span>{t('mailSync.interval')}</span>
        <input className="admin-input min-h-11!" max={1440} min={1} type="number" step={1}
          placeholder="10" value={value} onBlur={autosave.flush}
          onChange={(event) => { setValue(event.target.value); autosave.saveAfterRest({ value: event.target.value }) }}
          onKeyDown={(event) => { if (event.key === 'Enter') autosave.flush() }} />
      </label>
      <p className={`text-sm ${held ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx2)]'}`}>
        {t('mailSync.defaultHint')}
      </p>
      <SaveStatus error={formErrorMessage(autosave.error, t('mailSync.saveError'))} onRetry={autosave.retry}
        state={autosave.error instanceof IntervalHeld ? 'idle' : autosave.state} />
    </div>
  )
}

/** Shared by personal Google/accounts and the selected team's email-address page. */
export const MailSyncSettings = ({ accountId }: { accountId: string }) => {
  const { t } = useTranslation('settingsConnections')
  const query = useMailSyncSettings(accountId)
  return (
    <Section title={t('mailSync.title')} description={t('mailSync.description')}>
      <QueryState query={query} loadingLabel={t('accountPage.loading')} errorLabel={t('accountPage.loadError')}>
        {() => query.data ? <PollIntervalField key={accountId} accountId={accountId}
          settings={query.data} /> : null}
      </QueryState>
    </Section>
  )
}
