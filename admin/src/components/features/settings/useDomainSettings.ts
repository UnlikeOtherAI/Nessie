import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTeamCustomDomain } from '../../../facades/organization/custom-domain'

const isCustomDomainsUnavailable = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code === 'CUSTOM_DOMAINS_UNAVAILABLE'

export function useDomainSettings() {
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

  return { t, settings, save, test, remove, setDraft, unavailable, saved, hostname,
    dirty, busy, error, feedback, checked }
}
