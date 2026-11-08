import type { ReceiptSource } from './receipt-model'

export type IntakeRule = { id: string; mailbox: string; sender: string; subject: string; attachmentsOnly: boolean }
export type FileChoice = { source: ReceiptSource; error?: 'unsupported' | 'oversized' | 'empty' }
export type IntakeBatch = { id: string; receiptIds: string[]; rejected: { filename: string; error: string }[]
  status: 'retained' | 'paused' | 'complete' }
export type ReceiptIntake = {
  address: string; rules: IntakeRule[]; ruleDraft?: IntakeRule; selectedRuleId: string; nextRule: number
  ruleErrors: Record<string, string>
  fileDrafts: Record<string, { choices: FileChoice[]; checking: boolean; selection: number }>
  nextSource: number; batches: IntakeBatch[]; selectedBatchId?: string; fileErrors: Record<string, string>
  sourceView?: { receiptId: string; sourceId: string; returnRoute: string; movementId?: string; page?: number }
}
export const initialReceiptIntake = (): ReceiptIntake => ({
  address: 'studio.receipts@example.nessie.works', rules: [{ id: 'officelab', mailbox: 'Studio billing mailbox',
    sender: 'billing@officelab.example', subject: 'Your receipt', attachmentsOnly: true }],
  selectedRuleId: 'officelab', nextRule: 1, ruleErrors: {}, fileDrafts: {}, nextSource: 1, batches: [], fileErrors: {},
})
