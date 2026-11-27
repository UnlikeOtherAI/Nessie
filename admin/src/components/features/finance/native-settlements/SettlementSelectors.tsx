import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import type { SettlementSelectors } from '../../../../facades/finance-native-settlements/provider'
import { isCurrentTeamContent, readTeamContentContext } from '../../../../lib/team-content-context'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { FinanceDraftClientPicker } from '../drafts/FinanceDraftClientPicker'

type ReferenceProps = Parameters<NonNullable<SettlementSelectors['evidencePicker']>>[0]

/** The same original bank or cash reference in this team has one source key, including after a reload. */
async function statementReferenceKey(team: string, reference: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(['nessie.finance.observed-reference.v1', team, reference]))))
  bytes[6] = (bytes[6]! & 15) | 128
  bytes[8] = (bytes[8]! & 63) | 128
  const hex = Array.from(bytes.subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function StatementReference({ onSelect, onClose }: ReferenceProps) {
  const { t } = useTranslation('financeNativeSettlements')
  const { t: common } = useTranslation('common')
  const admission = useFinancePageAdmission()
  const [value, setValue] = useState('')
  const [error, setError] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const reference = value.trim().normalize('NFC')
    if (!reference || reference.length > 500 || !admission.enabled || !admission.teamId) return
    const content = readTeamContentContext()
    try {
      const sourceKey = await statementReferenceKey(admission.teamId, reference)
      if (isCurrentTeamContent(content)) onSelect({ label: reference, evidence: { kind: 'manual',
        reference, sourceKey, attachmentId: null } })
    } catch { setError(true) }
  }
  return <Dialog open title={t('statementReference')} onClose={onClose}>
    <form className="grid gap-3" data-nessie-private onSubmit={e => { void submit(e) }}>
      <FormField label={t('statementReference')} help={t('statementReferenceHelp')} required>
        <Input value={value} maxLength={500} required onChange={e => { setValue(e.target.value); setError(false) }} />
      </FormField>
      {error ? <p role="alert">{t('states.unavailable')}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="admin-button admin-button-primary">{t('useReference')}</button>
        <button type="button" className="admin-button admin-button-secondary" onClick={onClose}>{common('cancel')}</button>
      </div>
    </form>
  </Dialog>
}

export const settlementSelectors: SettlementSelectors = {
  clientPicker: ({ role, onClose, onSelect }) => <FinanceDraftClientPicker slot={role === 'payer' ? 'payer' : 'billTo'}
    beforeCover={async () => undefined} onClose={onClose} onSelect={client => onSelect({
      reference: client.reference, label: client.displayName || client.reference.nativeRecordId })} />,
  evidencePicker: props => <StatementReference {...props} />,
}
