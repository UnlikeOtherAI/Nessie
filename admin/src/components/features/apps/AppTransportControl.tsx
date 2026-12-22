import { Skeleton } from '../../primitives/Skeleton'
import { useState } from 'react'
import type { AppDetailRecord } from '@nessie/schemas'

import { useCorrectCustomAppTransport, useCustomAppTransport } from '../../../facades/apps/transport-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { appText } from '../../../i18n/apps'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { SaveStatus } from '../../shared/SaveStatus'

/**
 * The way Nessie talks to the app's address. Choosing one saves it
 * (docs/standards/design-system.md → "Settings save as they change"); a
 * refusal puts back the one in use and says why.
 */
export function useTransportForm(appId: string, current: 'http' | 'sse') {
  const [transport, setTransport] = useState(current)
  const [base, setBase] = useState(current)
  // The method in use moved — this page's write landing, or somebody else's: the select follows it.
  if (base !== current) {
    setBase(current)
    setTransport(current)
  }
  const [error, setError] = useState<string | null>(null)
  const correct = useCorrectCustomAppTransport()
  const autosave = useAutosave<{ transport: 'http' | 'sse' }>(
    (change) => correct.mutateAsync({ appId, transport: change.transport }),
    (_change, cause) => {
      setError(formErrorMessage(cause, appText('manage.transportSaveFailed')))
      setTransport(current)
    },
  )

  const change = (next: 'http' | 'sse') => {
    setTransport(next)
    setError(null)
    if (next !== current) autosave.save({ transport: next })
  }
  return { transport, change, error, autosave }
}

const TransportForm = ({ appId, current, url }: {
  appId: string
  current: 'http' | 'sse'
  url: string
}) => {
  const { transport, change, error, autosave } = useTransportForm(appId, current)
  return (
    <div className="grid gap-3">
      <p className="text-sm text-[color:var(--tx2)]">{appText('manage.transportExplanation')}</p>
      <div className="min-w-0 text-sm">
        <span className="text-[color:var(--tx2)]">{appText('manage.transportAddress')}</span>
        <p className="break-all text-[color:var(--tx)]" data-testid="app-transport-address">{url}</p>
      </div>
      <FormField label={appText('manage.transportLabel')}>
        <Select onChange={(event) => {
          const next = event.target.value as 'http' | 'sse'
          change(next)
        }} value={transport}>
          <option value="http">{appText('manage.transportHttp')}</option>
          <option value="sse">{appText('manage.transportSse')}</option>
        </Select>
      </FormField>
      <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} />
    </div>
  )
}

/** Only the existing custom-app owner/admin can correct protocol, never URL. */
export const AppTransportControl = ({ app }: { app: AppDetailRecord }) => {
  const transport = useCustomAppTransport(app.id, app.canEditTransport)
  if (!app.canEditTransport) return null
  if (transport.isPending) return <Skeleton label={appText('manage.transportLoading')} variant="list" />
  if (!transport.data) {
    return <p className="text-sm text-[color:var(--danger-text)]" role="alert">{appText('manage.transportLoadFailed')}</p>
  }
  return <TransportForm appId={app.id} current={transport.data.transport} key={app.id} url={transport.data.url} />
}
