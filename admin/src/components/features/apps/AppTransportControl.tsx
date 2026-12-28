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
export function useTransportForm(appId: string) {
  // Read the accepted method in the same render as the save status. A parent
  // prop can still hold the old method until the query notification runs.
  const query = useCustomAppTransport(appId)
  const [choice, setChoice] = useState<'http' | 'sse'>()
  const correct = useCorrectCustomAppTransport()
  const autosave = useAutosave<{ transport: 'http' | 'sse' }>(
    (change) => correct.mutateAsync({ appId, transport: change.transport }),
  )
  const error = autosave.state === 'failed'
    ? formErrorMessage(autosave.error, appText('manage.transportSaveFailed')) : null
  // While a write is in flight the next choice can be the original server value.
  // Compare against the visible choice so that reversal still reaches the queue.
  const transport = autosave.state === 'saving' ? choice : query.data?.transport
  const change = (next: 'http' | 'sse') => {
    if (next === transport) return
    setChoice(next)
    autosave.save({ transport: next })
  }
  return { query, transport, change, error, autosave }
}

const TransportForm = ({ appId }: { appId: string }) => {
  const { query, transport, change, error, autosave } = useTransportForm(appId)
  return (
    <QueryState className="py-2" query={query}
      loadingLabel={appText('manage.transportLoading')} errorLabel={appText('manage.transportLoadFailed')}>
      {() => query.data && (
        <div className="grid gap-3">
          <p className="text-sm text-[color:var(--tx2)]">{appText('manage.transportExplanation')}</p>
          <div className="min-w-0 text-sm">
            <span className="text-[color:var(--tx2)]">{appText('manage.transportAddress')}</span>
            <p className="break-all text-[color:var(--tx)]" data-testid="app-transport-address">{query.data.url}</p>
          </div>
          <FormField label={appText('manage.transportLabel')}>
            <Select onChange={(event) => change(event.target.value as 'http' | 'sse')} value={transport}>
              <option value="http">{appText('manage.transportHttp')}</option>
              <option value="sse">{appText('manage.transportSse')}</option>
            </Select>
          </FormField>
          <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} />
        </div>
      )}
    </QueryState>
  )
}

/** Only the existing custom-app owner/admin can correct protocol, never URL. */
export const AppTransportControl = ({ app }: { app: AppDetailRecord }) =>
  app.canEditTransport ? <TransportForm appId={app.id} key={app.id} /> : null
