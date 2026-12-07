import type { PayrollDetail, PayrollHome } from '@nessie/schemas/finance-payroll-records'

export type PayrollCommands = PayrollHome['allowedCommands']
export function runGuidance(run: Pick<PayrollDetail, 'status' | 'entries' | 'canApprove' | 'needsOtherApprover'>,
  commands: PayrollCommands, needsPreparation: boolean) {
  if (run.status === 'finalized') return 'finished'
  if (run.status === 'approved') return commands.includes('finalize') ? 'finish' : 'waitFinish'
  if (run.canApprove && commands.includes('approve')) return 'approve'
  if (!needsPreparation && run.needsOtherApprover) return 'otherApprover'
  if (needsPreparation || !run.entries.length) return commands.includes('entry') ? 'prepare' : 'waitPrepare'
  return 'waitApprove'
}
