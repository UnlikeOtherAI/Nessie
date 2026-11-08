import { financeField, type FinanceCommand, type FinanceTransition } from './finance-records'
import { receiptForScreen, editReceiptField, discardReceiptDraft } from './receipt-editor'
import { getReceipt, putReceipt, setReceiptLineEditor, updateReceiptDomain, type ReceiptFields } from './receipt-model'

export const reduceReceiptDecisions = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command, domain = session.records.receipts
  if (nodeId === 'button_477') {
    const choice = financeField(session, 'duplicate_compare', 'select_2386',
      domain.decisionDraft?.canonicalId === 'office-email' ? 'Email copy' : 'First upload')
    session = updateReceiptDomain(session, { decisionDraft: { canonicalId: choice === 'Email copy' ? 'office-email' : 'office',
      reason: domain.decisionDraft?.reason ?? '' } })
  }
  if (nodeId === 'button_481' || nodeId === 'button_486') {
    const kind = nodeId === 'button_481' ? 'duplicate' : 'separate'
    const canonicalId = kind === 'duplicate'
      ? domain.decisionDraft?.canonicalId ?? domain.duplicate.canonicalId : 'office'
    const reason = kind === 'separate' ? financeField(session, screen, 'input_484',
      'Two separate purchases with the same total') : ''
    if (['office', 'office-email'].some(id => getReceipt(session, id)?.status === 'Deleted')) {
      return { session, destination: 'duplicates' }
    }
    const decision = { kind, canonicalId, reason, revision: domain.duplicate.revision } as const
    if (kind !== domain.duplicate.kind || canonicalId !== domain.duplicate.canonicalId
      || reason !== domain.duplicate.reason) {
      const office = getReceipt(session, 'office')!, email = getReceipt(session, 'office-email')!
      const movementId = office.movementId ?? email.movementId
      for (const receipt of [office, email]) {
        const alternate = kind === 'duplicate' && receipt.id !== canonicalId
        session = putReceipt(session, { ...receipt, status: alternate ? 'Duplicate'
          : receipt.status === 'Duplicate' ? 'Needs review' : receipt.status,
        movementId: kind === 'duplicate' ? alternate ? undefined : movementId : receipt.movementId })
      }
      session = updateReceiptDomain(session, { duplicate: { ...decision, revision: decision.revision + 1 } })
    }
    session = updateReceiptDomain(session, { decisionDraft: undefined,
      ...kind === 'duplicate' ? { selectedId: canonicalId === 'office' ? 'office-email' : 'office' } : {} })
  }
  if (nodeId === 'button_438' || nodeId === 'button_439') {
    const choice = nodeId === 'button_439' ? 'Latest value: £126.00'
      : financeField(session, screen, 'select_437')
    if (!['Latest value: £126.00', 'My value: £120.00'].includes(choice)) return {
      destination: screen, session: updateReceiptDomain(session, { errors: { select_437: 'choice' } }),
    }
    session = editReceiptField(session, 'receipt_review', 'input_293', choice.startsWith('Latest') ? '126.00' : '120.00')!
    session = updateReceiptDomain(session, { errors: {}, conflicts: { ...session.records.receipts.conflicts,
      [receiptForScreen(screen, session).id]: { field: 'total', status: 'selected' } } })
  }
  if (nodeId === 'button_393') {
    const receipt = receiptForScreen(screen, session)
    session = discardReceiptDraft(putReceipt(session, { ...receipt, status: 'Deleted', movementId: undefined,
      values: Object.fromEntries(Object.keys(receipt.values).map(key => [key, ''])) as ReceiptFields,
      lines: [], history: [{ title: 'Receipt deleted', text: '' }],
      sources: receipt.sources.map(source => ({ ...source, available: false, blob: undefined })) }), receipt.id)
    session = setReceiptLineEditor(session, receipt.id, undefined)
    if (['office', 'office-email'].includes(receipt.id)) {
      const sibling = getReceipt(session, receipt.id === 'office' ? 'office-email' : 'office')!
      if (sibling.status === 'Duplicate') session = putReceipt(session, { ...sibling, status: 'Needs review' })
      session = updateReceiptDomain(session, { duplicate: { kind: 'separate', canonicalId: sibling.id,
        reason: 'The other document was deleted.', revision: domain.duplicate.revision + 1 },
      decisionDraft: undefined, conflicts: { ...session.records.receipts.conflicts,
        [receipt.id]: { field: 'total', status: 'resolved' } } })
    }
    destination = 'receipt_deleted'
  }
  return { session, destination }
}
