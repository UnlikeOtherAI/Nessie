import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NewsletterChallengeProviderSchema, type NewsletterChallengeSettings } from '@nessie/schemas'

import { useUpdateNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { FormActions, FormError, FormSuccess } from '../../../../shared/FormActions'
import { Input, Select } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { useNewsletterRefusal } from '../newsletter-errors'

const NONE = ''
const PROVIDERS = NewsletterChallengeProviderSchema.options

/**
 * The team's managed challenge, under its own keys: which provider, the site
 * key the widget is drawn with, and the secret the server verifies with. The
 * secret is written once and never read back; the field shows that one is
 * held. Nessie never ships a key of its own for every customer's site, so
 * "none" is a real choice, and every form keeps its built-in protection
 * either way.
 */
export const ChallengeSettings = ({ stored }: { stored: NewsletterChallengeSettings | null }) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  const [provider, setProvider] = useState<string>(stored?.provider ?? NONE)
  const [siteKey, setSiteKey] = useState(stored?.siteKey ?? '')
  const [secret, setSecret] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [state, setState] = useState<{ error: string } | 'saved' | null>(null)
  const formId = useId()
  const chosen = PROVIDERS.find((value) => value === provider) ?? null
  const needsSecret = chosen !== null && !(stored?.secretSet && stored.provider === chosen)
  const ready = chosen === null || (Boolean(siteKey.trim()) && (!needsSecret || Boolean(secret.trim())))

  const save = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!ready) return
    setState(null)
    const challenge = chosen === null ? null : {
      provider: chosen, siteKey: siteKey.trim(), ...(secret.trim() ? { secret: secret.trim() } : {}),
    }
    update.mutateAsync({ challenge })
      .then(() => { setSecret(''); setState('saved') })
      .catch((failure: unknown) => setState({ error: refusal(failure, t('errors.notSaved')) }))
  }

  return (
    <form className="grid gap-3" id={formId} noValidate onSubmit={save}>
      <FormField help={t('settings.challenge.providerHelp')} label={t('settings.challenge.provider')}>
        <Select
          onChange={(event) => { setProvider(event.target.value); setState(null); setAttempted(false) }}
          value={provider}
        >
          <option value={NONE}>{t('settings.challenge.none')}</option>
          {PROVIDERS.map((value) => <option key={value} value={value}>{t(`settings.challenge.providers.${value}`)}</option>)}
        </Select>
      </FormField>
      {chosen ? (
        <>
          <FormField error={attempted && !siteKey.trim() ? commonT('required') : undefined}
            help={t(`settings.challenge.siteKeyHelp.${chosen}`)} label={t('settings.challenge.siteKey')} required>
            <Input mono onChange={(event) => { setSiteKey(event.target.value); setState(null) }} value={siteKey} />
          </FormField>
          <FormField
            error={attempted && needsSecret && !secret.trim() ? commonT('required') : undefined}
            help={stored?.secretSet && stored.provider === chosen ? t('settings.challenge.secretHeld') : t('settings.challenge.secretHelp')}
            label={t('settings.challenge.secret')}
            required={needsSecret}
          >
            <Input autoComplete="off" mono onChange={(event) => { setSecret(event.target.value); setState(null) }}
              type="password" value={secret} />
          </FormField>
        </>
      ) : null}
      {state === 'saved' ? <FormSuccess>{t('settings.saved')}</FormSuccess> : null}
      {state && state !== 'saved' ? <FormError>{state.error}</FormError> : null}
      <FormActions>
        <button className="admin-button admin-button-primary admin-button-compact" disabled={update.isPending}
          type="submit">{t('settings.challenge.save')}</button>
      </FormActions>
    </form>
  )
}
