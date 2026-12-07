import { useLocation, useParams } from 'react-router-dom'
import { payrollId, payrollPath, usePayrollAccess, usePayrollHome, usePayrollRun,
  usePayrollSlip } from '../facades/finance-payroll/api'
import { useFinancePageAdmission } from '../facades/finance-page-read'
import { PayrollPeople } from '../components/features/finance/payroll/People'
import { PayrollRuns, RunReview } from '../components/features/finance/payroll/Runs'
import { Payslip, PersonRun } from '../components/features/finance/payroll/Entry'
import { PayrollPage, PayrollReadState, usePayrollCopy } from '../components/features/finance/payroll/shared'

function PayrollContents() {
  const { pathname } = useLocation()
  const { workerId, runId, payslipId } = useParams()
  const { t } = usePayrollCopy()
  const admission = useFinancePageAdmission()
  const access = usePayrollAccess()
  const people = pathname.startsWith(payrollPath + '/people')
  const allowed = !!(access.data && access.canUse() && (people ? access.data.peopleVisible : access.data.runsVisible))
  const home = usePayrollHome(allowed)
  const run = usePayrollRun(runId, allowed)
  const slip = usePayrollSlip(payslipId, allowed)
  const correct = pathname.endsWith('/correct')
  const detail = runId ? run : payslipId ? slip : null
  const invalid = [workerId, runId, payslipId].some(id => id !== undefined && !payrollId(id))
  const statePage = (body: React.ReactNode) => <PayrollPage back="/finance" title={t(people ? 'people' : 'payroll')}>{body}</PayrollPage>
  if (invalid) return statePage(<p>{t('notFound')}</p>)
  if (!admission.enabled || !allowed || !home.data || !home.canUse() || (detail && !detail.canUse())) {
    const failed = [access, home, detail].find(q => q?.error)
    return statePage(<PayrollReadState denied={!admission.enabled || !!access.data && access.canUse() && !allowed}
      deniedHeading={people ? 'deniedPeople' : 'deniedRuns'} error={failed?.error} retry={failed?.refetch} />)
  }
  const session = { home: home.data, canUse: () => access.canUse() && home.canUse() && (!detail || detail.canUse()),
    refresh: () => { home.refetch(); detail?.refetch() } }
  if (payslipId && slip.data) return <Payslip slip={slip.data} session={session} />
  if (runId && run.data) return workerId ? <PersonRun session={session} run={run.data} workerId={workerId} />
    : <RunReview session={session} run={run.data} correct={correct} />
  if (people) {
    const person = home.data.employees.find(p => p.id === workerId)
    return workerId && !person ? statePage(<p>{t('notFound')}</p>) :
      <PayrollPeople session={session} person={person} adding={pathname.endsWith('/new')} />
  }
  return <PayrollRuns session={session} adding={pathname.endsWith('/new')} />
}

export function StaffPayrollPage() {
  const { pathname } = useLocation()
  const admission = useFinancePageAdmission()
  return <PayrollContents key={admission.identity + pathname} />
}

export { PayrollTimePage } from '../components/features/finance/payroll-time/PayrollTimePage'
