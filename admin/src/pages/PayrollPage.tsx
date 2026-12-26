import { useLocation, useParams } from 'react-router-dom'
import { ownPayrollSlipRefusal, payrollApi, payrollId, payrollPath, runPath, usePayrollAccess, usePayrollHome,
  usePayrollRun, usePayrollSlip } from '../facades/finance-payroll/api'
import { useFinancePageAdmission } from '../facades/finance-page-read'
import { PayrollPeople } from '../components/features/finance/payroll/People'
import { PayrollRuns, RunReview } from '../components/features/finance/payroll/Runs'
import { PersonRun } from '../components/features/finance/payroll/Entry'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { ownPayslipPath } from '../components/features/finance/employee/useEmployeeFinance'
import { PayslipDocument } from '../components/features/finance/payroll/PayslipDocument'
import { button, PayrollPage, PayrollReadState, usePayrollCopy } from '../components/features/finance/payroll/shared'
import { FinanceTermsGate } from '../components/features/finance/terms/FinanceTermsGate'
import { FinanceBooksProvider } from '../components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { useActiveFinanceEntity } from '../facades/finance-entities/active-entity'
import { PayrollTimePage as InnerPayrollTimePage } from '../components/features/finance/payroll-time/PayrollTimePage'

function PayrollContents() {
  const { pathname } = useLocation()
  const open = useOpenRoute()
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
  const refusal = ownPayrollSlipRefusal(slip.error)
  if (payslipId && admission.enabled && allowed && refusal) {
    return <PayrollPage title={t('payslip')} back={payrollPath}>
      <div className="grid justify-items-start gap-3">
        <p>{t(refusal === 'own' ? 'ownSlipHelp' : 'recipientChanged')}</p>
        {refusal === 'own' && <button className={button} type="button"
          onClick={() => { void open(ownPayslipPath(payslipId)) }}>
          {t('ownSlipOpen')}
        </button>}
      </div>
    </PayrollPage>
  }
  if (!admission.enabled || !allowed || !home.data || !home.canUse() || (detail && !detail.canUse())) {
    const failed = [access, home, detail].find(q => q?.error)
    return statePage(<PayrollReadState denied={!admission.enabled || !!access.data && access.canUse() && !allowed}
      deniedHeading={people ? 'deniedPeople' : 'deniedRuns'} error={failed?.error} retry={failed?.refetch} />)
  }
  const session = { home: home.data, canUse: () => access.canUse() && home.canUse() && (!detail || detail.canUse()),
    refresh: () => { home.refetch(); detail?.refetch() } }
  if (payslipId && slip.data) return <PayslipDocument view={slip.data.view} back={runPath(slip.data.period.id)}
    downloadPath={session.home.actions.includes('export') ?
      payrollApi + '/payslips/' + encodeURIComponent(payslipId) + '/download' : undefined} canUse={session.canUse} />
  if (runId && run.data) return workerId ? <PersonRun session={session} run={run.data} workerId={workerId} />
    : <RunReview session={session} run={run.data} correct={correct} />
  if (people) {
    const person = home.data.employees.find(p => p.id === workerId)
    return workerId && !person ? statePage(<p>{t('notFound')}</p>) :
      <PayrollPeople session={session} person={person} adding={pathname.endsWith('/new')} />
  }
  return <PayrollRuns session={session} adding={pathname.endsWith('/new')} />
}

function PayrollForBusiness() {
  const { pathname } = useLocation()
  const admission = useFinancePageAdmission()
  const { bookEntityId } = useActiveFinanceEntity()
  // Another business is another payroll: nothing typed for one may stay for the next.
  return <PayrollContents key={JSON.stringify([admission.identity, bookEntityId, pathname])} />
}

export function StaffPayrollPage() {
  return <FinanceTermsGate><FinanceBooksProvider><PayrollForBusiness /></FinanceBooksProvider></FinanceTermsGate>
}

export function PayrollTimePage() {
  return <FinanceTermsGate><InnerPayrollTimePage /></FinanceTermsGate>
}
