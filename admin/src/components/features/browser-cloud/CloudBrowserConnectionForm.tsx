import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { CloudBrowserScope } from '../../../lib/api-client'
import { FieldLabel } from '../../primitives/FieldLabel'
import { FormError, FormSuccess } from '../../shared/FormActions'
import { useConnectCloudBrowser } from '../../../facades/browser-cloud/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'

type CloudBrowserConnectionFormProps = {
  scope: CloudBrowserScope
  /** Required at team scope: which team the account belongs to. */
  teamId?: string | null
  /** Shown above the fields; each scope explains itself differently. */
  blurb: string
  connected: boolean
  reconnect?: boolean
  onDone?: () => void
}

/**
 * The one connect form, used by both scopes.
 *
 * The scope is a prop rather than a control: which account a key belongs to is
 * decided by the surface that accepted it — the owner-only organisation or
 * team settings, or a person's own account settings — because Browserbase
 * authenticates by API key alone and nothing about a key says whose it is.
 */
export const CloudBrowserConnectionForm = ({
  scope,
  teamId = null,
  blurb,
  connected,
  reconnect = false,
  onDone,
}: CloudBrowserConnectionFormProps) => {
  const { t } = useTranslation('browserCloud')
  const connect = useConnectCloudBrowser()
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setNotice(null)
    connect.mutate(
      {
        apiKey: apiKey.trim(),
        scope,
        ...(teamId ? { teamId } : {}),
      },
      {
        onError: (cause: unknown) => setError(formErrorMessage(cause, t('connection.keyFailed'))),
        onSuccess: () => {
          setApiKey('')
          setNotice(t(connected ? 'connection.keyReplaced' : reconnect ? 'connection.reconnected' : 'connection.connected'))
          onDone?.()
        },
      },
    )
  }

  return (
    <form className="mt-4 grid gap-3" onSubmit={submit}>
      <p className="text-sm text-[color:var(--tx2)]">{blurb}</p>
      <label className="grid gap-1">
        <FieldLabel htmlFor={`cloud-browser-api-key-${scope}`}>{t('connection.apiKey')}</FieldLabel>
        <input
          autoComplete="off"
          className="admin-input"
          id={`cloud-browser-api-key-${scope}`}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder={connected ? t('connection.replaceKeyPlaceholder') : reconnect ? t('connection.reconnectPlaceholder') : t('connection.keyPrefix')}
          required
          type="password"
          value={apiKey}
        />
      </label>
      <p className="text-xs text-[color:var(--tx3)]">
        {t('connection.storedKeyHelp')}
      </p>
      <div className="flex items-center gap-3">
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={connect.isPending || apiKey.trim() === ''}
          type="submit"
        >
          {connect.isPending
            ? t('connection.verify')
            : t(connected ? 'connection.replace' : reconnect ? 'connection.reconnect' : 'connection.connect')}
        </button>
        <span className="text-xs text-[color:var(--tx3)]">
          {t('connection.verifyHelp')}
        </span>
      </div>
      <FormError>{error}</FormError>
      <FormSuccess>{notice}</FormSuccess>
    </form>
  )
}
