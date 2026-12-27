import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { FormError, FormSuccess } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { useConnectCloudBrowser } from '../../../facades/browser-cloud/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { claimError } from '../../../lib/claimed-errors'

type CloudBrowserConnectionFormProps = {
  /** Shown above the fields; each scope explains itself differently. */
  blurb: string
  connected: boolean
  initialProjectId?: string
  reconnect?: boolean
  onDone?: () => void
}

/** The instance superuser's encrypted provider credential form. */
export const CloudBrowserConnectionForm = ({
  blurb,
  connected,
  initialProjectId = '',
  reconnect = false,
  onDone,
}: CloudBrowserConnectionFormProps) => {
  const { t } = useTranslation('browserCloud')
  const { t: commonText } = useTranslation('common')
  const connect = useConnectCloudBrowser()
  const [apiKey, setApiKey] = useState('')
  const [projectId, setProjectId] = useState(initialProjectId)
  const keyInput = useRef<HTMLInputElement>(null)
  const projectInput = useRef<HTMLInputElement>(null)
  const [missing, setMissing] = useState({ apiKey: false, projectId: false })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const clearResult = () => {
    setError(null)
    setNotice(null)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (connect.isPending) return
    clearResult()
    const required = { apiKey: !apiKey.trim(), projectId: !projectId.trim() }
    setMissing(required)
    if (required.apiKey || required.projectId) {
      const first = required.apiKey ? keyInput : projectInput
      first.current?.focus()
      return
    }
    connect.mutate(
      {
        apiKey: apiKey.trim(),
        scope: 'platform',
        projectId: projectId.trim(),
      },
      {
        onError: (cause: unknown) => {
          claimError(cause)
          setError(formErrorMessage(cause, t('connection.keyFailed')))
        },
        onSuccess: () => {
          setApiKey('')
          setNotice(t(connected ? 'connection.keyReplaced' : reconnect ? 'connection.reconnected' : 'connection.connected'))
          onDone?.()
        },
      },
    )
  }

  return (
    <form className="mt-4 grid gap-3" noValidate onChange={clearResult} onSubmit={submit}>
      <p className="text-sm text-[color:var(--tx2)]">{blurb}</p>
      <FormField error={missing.apiKey ? commonText('required') : undefined}
        id="cloud-browser-api-key-platform" label={t('connection.apiKey')} required>
        <Input
          autoComplete="off"
          disabled={connect.isPending}
          onChange={(event) => {
            setApiKey(event.target.value)
            if (missing.apiKey) setMissing({ ...missing, apiKey: false })
          }}
          placeholder={connected ? t('connection.replaceKeyPlaceholder') : reconnect ? t('connection.reconnectPlaceholder') : t('connection.keyPrefix')}
          ref={keyInput}
          type="password"
          value={apiKey}
        />
      </FormField>
      <FormField error={missing.projectId ? commonText('required') : undefined}
        id="cloud-browser-project-id" label={t('platform.projectId')} required>
        <Input autoComplete="off" disabled={connect.isPending} ref={projectInput} value={projectId}
          onChange={(event) => {
            setProjectId(event.target.value)
            if (missing.projectId) setMissing({ ...missing, projectId: false })
          }} />
      </FormField>
      <p className="text-xs text-[color:var(--tx3)]">
        {t('connection.storedKeyHelp')}
      </p>
      <div className="flex items-center gap-3">
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={connect.isPending}
          type="submit"
        >
          {connect.isPending
            ? t('connection.verify')
            : t(connected ? 'connection.replace' : reconnect ? 'connection.reconnect' : 'connection.connect')}
        </button>
        <span className="text-xs text-[color:var(--tx3)]">
          {t('platform.verifyHelp')}
        </span>
      </div>
      <FormError>{error}</FormError>
      <FormSuccess>{notice}</FormSuccess>
    </form>
  )
}
