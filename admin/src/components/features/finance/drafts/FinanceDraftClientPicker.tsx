import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceClientCapabilities, FinanceClientRecord, FinanceClientRef, FinanceClientRole } from '@nessie/schemas'
import { useFinanceClientResolution, financeFailureState } from '../../../../facades/finance-clients/hooks'
import { useFinanceClientCreateAdmission } from '../../../../facades/finance-clients/create-admission'
import { currentFinanceClient } from '../../../../facades/finance-clients/model'
import { readTeamContentContext, isCurrentTeamContent } from '../../../../lib/team-content-context'
import { CrmRecordPicker } from '../../comms/crm-records/CrmRecordPicker'
import { CreateCrmRecordDialog } from '../../comms/crm-records/CreateCrmRecordDialog'
import { Dialog } from '../../../shared/Dialog'
import { financeDirectoryKey, useFinanceClientDirectory } from '../live/useFinanceClientDirectory'
import { FinanceClientState } from '../live/FinanceClientState'

type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>
const partyChoices = { billTo: 'drafts.chooseBillTo', payer: 'drafts.choosePayer', deliveryContact: 'drafts.chooseDeliveryContact' } as const
export const FinanceDraftClientPicker = ({ personOnly, slot, beforeCover, onSelect, onClose }: {
  personOnly?: boolean
  onSelect: (client: FinanceClientRecord) => void;
  onClose: () => void
} & ({ slot: 'filter'; beforeCover?: never } | { slot?: keyof typeof partyChoices; beforeCover: () => Promise<void> })) => {
  const { t } = useTranslation('finance')
  const [role, setRole] = useState<FinanceClientRole>(personOnly ? 'person' : 'business')
  const [candidate, setCandidate] = useState<{ reference: FinanceClientRef; fence: string } | null>(null)
  const { admission, capabilities, source, sourceFence, control, restart } = useFinanceClientDirectory(
    role, setRole, (reference, fence) => setCandidate({ reference, fence }), personOnly)
  const [creating, setCreating] = useState<Ready | null>(null)
  const [storageError, setStorageError] = useState(false)
  const context = useRef(readTeamContentContext())
  const live = useRef({ identity: admission.identity, mounted: true })
  live.current.identity = admission.identity
  useEffect(() => { const state = live.current; state.mounted = true; return () => { state.mounted = false } }, [])
  const createAdmission = useFinanceClientCreateAdmission(beforeCover ? source : null, role)
  const chooseAgain = () => { setCandidate(null); restart() }
  if (creating) {
    const identity = admission.identity
    const nativeRole = creating.roles.find(item => item.role === role && item.state === 'ready')
    const nativeObjectId = nativeRole?.state === 'ready' ? nativeRole.nativeObjectId : undefined
    return <CreateCrmRecordDialog kind="objects" scope={{ kind: 'objects', provider: creating.binding.provider,
      teamId: creating.binding.teamId, authorityId: creating.binding.authorityId,
      authorityVersion: creating.provenance.authorityVersion,
      objectId: nativeObjectId }}
      initialName={control.search} onClose={() => setCreating(null)} onCreated={(id, scope) => {
        if (!live.current.mounted || live.current.identity !== identity
          || !isCurrentTeamContent(context.current)) return
        setCreating(null)
        if (scope.provider !== creating.binding.provider || scope.teamId !== creating.binding.teamId
          || scope.authorityId !== creating.binding.authorityId || scope.objectId !== nativeObjectId) return
        setCandidate({ reference: { organizationId: creating.binding.organizationId, teamId: scope.teamId,
          provider: creating.binding.provider, authorityBindingId: creating.binding.authorityBindingId,
          nativeObjectId: scope.objectId!, nativeRecordId: id }, fence: financeDirectoryKey(creating) })
      }} />
  }
  return <Dialog title={t(slot === 'filter' ? 'live.chooseAgain' : partyChoices[slot ?? (personOnly ? 'deliveryContact' : 'billTo')])} onClose={onClose} open size="lg">
    <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]" data-nessie-private>
      {storageError ? <p role="alert">{t('drafts.states.storage')}</p> : null}
      {candidate && source ? candidate.fence !== sourceFence
        ? <FinanceClientState state="source_changed" retry={chooseAgain} />
        : <ResolveSelection reference={candidate.reference} source={source} chooseAgain={chooseAgain}
          onSelect={client => { if (capabilities.canUse()) onSelect(client) }} />
        : <CrmRecordPicker control={control} />}
      {!candidate && beforeCover && source && createAdmission.canCreate() && capabilities.canUse() ? <button type="button"
        className="admin-button admin-button-secondary min-h-11" onClick={() => {
          if (!capabilities.canUse() || !createAdmission.canCreate()) return
          void beforeCover().then(() => {
            if (capabilities.canUse() && createAdmission.canCreate()) setCreating(source)
          }).catch(() => setStorageError(true))
        }}>{t('drafts.createClient')}</button> : null}
    </div>
  </Dialog>
}
const ResolveSelection = ({ reference, source, onSelect, chooseAgain }: {
  chooseAgain: () => void
  reference: FinanceClientRef; source: Ready; onSelect: (client: FinanceClientRecord) => void
}) => {
  const fence = JSON.stringify([source.binding, source.roles, source.provenance])
  const resolved = useFinanceClientResolution(reference, fence)
  const sent = useRef(false)
  useEffect(() => {
    const data = resolved.data
    if (!data || !resolved.canUse() || sent.current) return
    if (!currentFinanceClient(reference, source, data)) return
    sent.current = true; onSelect(data.client)
  }, [onSelect, reference, resolved, source])
  const state = resolved.isError ? financeFailureState(resolved.error)
    : resolved.data && !currentFinanceClient(reference, source, resolved.data) ? 'source_changed' : 'pending'
  return <FinanceClientState state={state} chooseAgain={chooseAgain}
    retry={state === 'source_changed' ? chooseAgain : resolved.refetch} />
}
