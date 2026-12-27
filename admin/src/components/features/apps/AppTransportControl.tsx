import { useState } from 'react'
import type { AppDetailRecord } from '@nessie/schemas'

import { useCorrectCustomAppTransport, useCustomAppTransport } from '../../../facades/apps/transport-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAutosave } from '../../../hooks/useAutosave'
import { appText } from '../../../i18n/apps'
import { Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'

/**
 * The way Nessie talks to the app's address. Choosing one saves it
 * (docs/standards/design-system.md → "Settings save as they change"); a
 * refusal puts back the one in use and says why.
 */
export function useTransportForm(appId: string, current: 'http' | 'sse') {
  const [choice, setChoice] = useState(current)
  const correct = useCorrectCustomAppTransport()
  const autosave = useAutosave<{ transport: 'http' | 'sse' }>(
    (change) => correct.mutateAsync({ appId, transport: change.transport }),
  )
  const error = autosave.state === 'failed'
    ? formErrorMessage(autosave.error, appText('manage.transportSaveFailed')) : null
  // While a write is in flight the next choice can be the original server value.
  // Compare against the visible choice so that reversal still reaches the queue.
  const transport = autosave.state === 'saving' ? choice : current
  const change = (next: 'http' | 'sse') => {
    if (next === transport) return
    setChoice(next)
    autosave.save({ transport: next })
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
  return (
    <QueryState className="py-2" query={transport}
      loadingLabel={appText('manage.transportLoading')} errorLabel={appText('manage.transportLoadFailed')}>
      {() => transport.data && (
        <TransportForm appId={app.id} current={transport.data.transport} key={app.id} url={transport.data.url} />
      )}
    </QueryState>
  )
}
