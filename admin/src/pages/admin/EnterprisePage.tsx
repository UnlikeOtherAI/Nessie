import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { QueryState } from '../../components/shared/QueryState'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useTeamCustomDomain } from '../../facades/organization/custom-domain'
import { OrganizationAdministrationGate } from '../settings/OrganizationAdministrationGate'

const isCustomDomainsUnavailable = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code === 'CUSTOM_DOMAINS_UNAVAILABLE'

export function DomainSettings() {
  const { t } = useTranslation('settings')
  const { settings, save, test, remove } = useTeamCustomDomain()
  const [draft, setDraft] = useState<string | null>(null)
  const unavailable = isCustomDomainsUnavailable(settings.error)
  const saved = settings.data?.domain
  const hostname = draft ?? saved?.hostname ?? ''
  const dirty = hostname.trim().toLowerCase() !== (saved?.hostname ?? '')
  const busy = save.isPending || test.isPending || remove.isPending
  const error = save.error ?? test.error ?? remove.error
  const feedback = error instanceof ApiClientError && error.code === 'INVALID_HOSTNAME' ? t('enterprise.invalid')
    : error instanceof ApiClientError && error.code === 'DOMAIN_IN_USE' ? t('enterprise.inUse')
    : isCustomDomainsUnavailable(error) ? t('enterprise.unavailable')
    : formErrorMessage(error, t('enterprise.retry'))
  const checked = !dirty && test.data?.hostname === saved?.hostname ? test.data : null

  return <SettingsPanel title={t('enterprise.title')}>
    {unavailable ? (
      <p className="text-sm text-[color:var(--tx2)]" role="status">{t('enterprise.unavailable')}</p>
    ) : (
      <QueryState query={settings} loadingLabel={t('organization.checkingAccess')} errorLabel={t('enterprise.retry')}>
      {() => <div className="grid max-w-2xl gap-4">
        <form className="grid gap-2" onSubmit={event => {
          event.preventDefault()
          test.reset()
          remove.reset()
          save.mutate(hostname, { onSuccess: () => setDraft(null) })
        }}>
          <FormField label={t('enterprise.domain')}>
            <Input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              value={hostname} maxLength={254} disabled={busy}
              onChange={event => setDraft(event.target.value)} required />
          </FormField>
          <div>
            <button className="admin-button admin-button-primary" disabled={busy || !dirty || !hostname.trim()}>
              {t('enterprise.save')}</button>
          </div>
        </form>
        {saved && !dirty && <>
          <p>{t('enterprise.records')}</p>
          <dl className="grid gap-3">
            {[
              ['CNAME', saved.hostname, settings.data?.target],
              ['TXT', '_nessie.' + saved.hostname, saved.challenge],
            ].map(([type, name, value]) => <div key={type}>
              <dt><strong>{type}</strong> <code className="break-all">{name}</code></dt>
              <dd><code className="break-all">{value}</code></dd>
            </div>)}
          </dl>
          <p className="text-sm text-[color:var(--tx2)]">{t('enterprise.propagation')}</p>
          <div className="flex flex-wrap gap-2">
            <button className="admin-button admin-button-primary" type="button" disabled={busy} onClick={() => {
              save.reset(); remove.reset(); test.mutate()
            }}>{t(test.isPending ? 'enterprise.testing' : 'enterprise.test')}</button>
            <button className="admin-button" type="button" disabled={busy} onClick={() => {
              save.reset(); test.reset(); remove.mutate(undefined, { onSuccess: () => setDraft(null) })
            }}>{t('enterprise.remove')}</button>
          </div>
          {checked && <div role="status">
            {checked.routing && checked.ownership ? t('enterprise.ok') : <>
              {!checked.routing && <p>{t('enterprise.fixRoute')}</p>}
              {!checked.ownership && <p>{t('enterprise.fixProof')}</p>}
            </>}
          </div>}
        </>}
        {saved?.activeHostname && <p>{t('enterprise.connected', { hostname: saved.activeHostname })}</p>}
        <p className="text-sm text-[color:var(--tx2)]">{t('enterprise.original', { url: settings.data?.canonical })}</p>
        {error && <p role="alert">{feedback}</p>}
      </div>}
      </QueryState>
    )}
  </SettingsPanel>
}

export function EnterprisePage() {
  return <OrganizationAdministrationGate><DomainSettings /></OrganizationAdministrationGate>
}
