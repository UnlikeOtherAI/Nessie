import { useState, type FormEvent } from 'react'
import type { AppDetailRecord } from '@nessie/schemas'

import { useCorrectCustomAppTransport, useCustomAppTransport } from '../../../facades/apps/transport-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'

const TransportForm = ({ appId, current, url }: {
  appId: string
  current: 'http' | 'sse'
  url: string
}) => {
  const [transport, setTransport] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const correct = useCorrectCustomAppTransport()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    correct.mutate({ appId, transport }, {
      onError: (cause) => setError(formErrorMessage(cause, appText('manage.transportSaveFailed'))),
    })
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <p className="text-sm text-[color:var(--tx2)]">{appText('manage.transportExplanation')}</p>
      <div className="min-w-0 text-sm">
        <span className="text-[color:var(--tx2)]">{appText('manage.transportAddress')}</span>
        <p className="break-all text-[color:var(--tx)]" data-testid="app-transport-address">{url}</p>
      </div>
      <FormField label={appText('manage.transportLabel')}>
        <Select onChange={(event) => setTransport(event.target.value as 'http' | 'sse')} value={transport}>
          <option value="http">{appText('manage.transportHttp')}</option>
          <option value="sse">{appText('manage.transportSse')}</option>
        </Select>
      </FormField>
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <div>
        <button className="admin-button admin-button-primary" disabled={correct.isPending || transport === current} type="submit">
          {correct.isPending ? appText('manage.transportSaving') : appText('manage.transportSave')}
        </button>
      </div>
    </form>
  )
}

/** Only the existing custom-app owner/admin can correct protocol, never URL. */
export const AppTransportControl = ({ app }: { app: AppDetailRecord }) => {
  const transport = useCustomAppTransport(app.id, app.canEditTransport)
  if (!app.canEditTransport) return null
  if (transport.isPending) return <p className="text-sm text-[color:var(--tx3)]">{appText('manage.transportLoading')}</p>
  if (!transport.data) {
    return <p className="text-sm text-[color:var(--danger-text)]" role="alert">{appText('manage.transportLoadFailed')}</p>
  }
  return <TransportForm appId={app.id} current={transport.data.transport} key={`${app.id}:${transport.data.transport}`} url={transport.data.url} />
}
