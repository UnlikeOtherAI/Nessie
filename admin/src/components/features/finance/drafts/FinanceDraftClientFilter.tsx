import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRef } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientResolution } from '../../../../facades/finance-clients/hooks'
import { currentFinanceClient } from '../../../../facades/finance-clients/model'

/** A filter reference survives CRM refusal; only a fresh permitted read may name its current identity. */
export const FinanceDraftClientFilter = ({ reference }: { reference: FinanceClientRef }) => {
  const { t } = useTranslation('finance')
  const capabilities = useFinanceClientCapabilities()
  const source = capabilities.data?.state === 'ready' ? capabilities.data : null
  const matches = source && source.binding.organizationId === reference.organizationId
    && source.binding.teamId === reference.teamId && source.binding.provider === reference.provider
    && source.binding.authorityBindingId === reference.authorityBindingId
  return <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]" data-nessie-private>
    {matches ? <CurrentFilterIdentity reference={reference} source={source} /> : <p>{t('drafts.clientFilter')}</p>}
    <p>{t('drafts.savedNamesHint')}</p>
  </div>
}
const CurrentFilterIdentity = ({ reference, source }: {
  reference: FinanceClientRef; source: Extract<FinanceClientCapabilities, { state: 'ready' }>
}) => {
  const { t } = useTranslation('finance')
  const fence = JSON.stringify([source.binding, source.roles, source.provenance.authorityVersion,
    source.provenance.catalogSchemaVersion])
  const resolved = useFinanceClientResolution(reference, fence)
  const current = resolved.data && currentFinanceClient(reference, source, resolved.data) ? resolved.data.client : null
  return <p>{current?.displayName ? t('drafts.clientFilterNamed', { name: current.displayName }) : t('drafts.clientFilter')}</p>
}
