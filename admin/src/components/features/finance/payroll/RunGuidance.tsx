import type { PayrollDetail } from '@nessie/schemas/finance-payroll-records'
import { runGuidance, type PayrollCommands } from '../../../../facades/finance-payroll/run-guidance'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FinanceAccessDoorway } from '../FinanceTeamAccess'
import { button, usePayrollCopy } from './shared'

export function RunGuidance({ run, commands, needsPreparation }: {
  run: PayrollDetail; commands: PayrollCommands; needsPreparation: boolean
}) {
  const { t } = usePayrollCopy()
  const open = useOpenRoute()
  const step = runGuidance(run, commands, needsPreparation)
  return <div className="grid max-w-2xl justify-items-start gap-2">
    <p>{t('nextStep.' + step)}</p>
    {step === 'otherApprover' && <FinanceAccessDoorway />}
    {step === 'otherApprover' && run.canManageApprovalSettings && <>
      <p className="text-sm text-[color:var(--tx2)]">{t('nextStep.futureSettings')}</p>
      <button type="button" className={button} onClick={() => { void open(financeSettingsPath('payroll')) }}>
        {t('nextStep.settings')}
      </button>
    </>}
  </div>
}
