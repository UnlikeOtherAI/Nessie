import { useRef } from 'react'
import { FinanceClientCreateAdmissionSchema, type FinanceClientCapabilities,
  type FinanceClientRole } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { sameFinanceBinding } from './model'

type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>
/** Request-start-bounded native observation; the canonical create form reauthorises every write. */
export const useFinanceClientCreateAdmission = (source: Ready | null, role: FinanceClientRole) => {
  const api = useApiClient()
  const actor = useFinancePageAdmission()
  const capability = source?.roles.find(item => item.role === role)
  const object = capability?.state === 'ready' ? capability : null
  const fence = JSON.stringify([source?.binding, role, object, source?.provenance.authorityVersion,
    source?.provenance.catalogSchemaVersion, actor.identity])
  const currentFence = useRef(fence)
  currentFence.current = fence
  const read = useFinancePageRead(['create-admission', fence], async () => {
    if (!source || !object) throw new Error('Finance source unavailable')
    const query = new URLSearchParams({ authorityBindingId: source.binding.authorityBindingId,
      nativeObjectId: object.nativeObjectId, role })
    const result = FinanceClientCreateAdmissionSchema.parse(await api.get('/api/v1/finance/clients/create-admission?' + query))
    if (!sameFinanceBinding(result.binding, source.binding) || result.principalId !== actor.principalId
      || result.role !== role || result.nativeObjectId !== object.nativeObjectId
      || result.objectType !== object.objectType || result.schemaVersion !== object.schemaVersion
      || String(result.nativeSchemaVersion) !== source.provenance.catalogSchemaVersion
      || result.provenance.authorityVersion !== source.provenance.authorityVersion
      || result.provenance.catalogSchemaVersion !== source.provenance.catalogSchemaVersion)
      throw new Error('Finance create admission changed')
    return result
  }, Boolean(source && object && source.binding.organizationId === actor.organizationId
    && source.binding.teamId === actor.teamId), 'retire')
  return { ...read, canCreate: () => Boolean(currentFence.current === fence && read.canUse()
    && read.data && (read.data.create === 'allowed' || read.data.create === 'approval_required')) }
}
