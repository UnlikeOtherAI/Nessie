import { useEffect, useRef } from 'react'
import type { FinanceClientRecord, FinanceClientRef } from '@nessie/schemas'
import { useFinanceClientCapabilities, useFinanceClientResolution, financeFailureState } from '../../../../facades/finance-clients/hooks'
import { sameFinanceBinding, sameFinanceReference } from '../../../../facades/finance-clients/model'
import { FinanceClientState } from '../live/FinanceClientState'
export const DraftInitialParty = ({ reference, onSelect }: {
  reference: FinanceClientRef; onSelect: (client: FinanceClientRecord) => void
}) => {
  const capabilities = useFinanceClientCapabilities()
  const source = capabilities.data?.state === 'ready' ? capabilities.data : null
  const resolution = useFinanceClientResolution(reference, JSON.stringify(source?.binding))
  const sent = useRef(false)
  useEffect(() => {
    const data = resolution.data
    if (sent.current || !source || !data || !resolution.canUse() || !capabilities.canUse()) return
    const role = source.roles.find(item => item.state === 'ready'
      && item.nativeObjectId === reference.nativeObjectId)
    if (role?.state !== 'ready' || role.role !== data.client.role || role.schemaVersion !== data.client.schemaVersion
      || data.provenance.authorityVersion !== source.provenance.authorityVersion
      || data.provenance.catalogSchemaVersion !== source.provenance.catalogSchemaVersion) return
    if (!sameFinanceBinding(source.binding, data.binding)
      || !sameFinanceReference(reference, data.client.reference)) return
    sent.current = true; onSelect(data.client)
  }, [capabilities, onSelect, reference, resolution, source])
  return <FinanceClientState state={resolution.isError ? financeFailureState(resolution.error)
    : capabilities.isError ? financeFailureState(capabilities.error) : 'pending'} retry={capabilities.refetch} />
}
