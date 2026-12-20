import { fin, group, type FinanceHelpKey, type FinanceHelpPageContent } from './content'

const pay = (key: string): FinanceHelpKey => `financePayroll:${key}`
const time = (key: string): FinanceHelpKey => `payrollTime:${key}`
const imports = (key: string): FinanceHelpKey => `payrollImport:${key}`

/** Quote the controls and explanations on the payroll screens without reading any record values. */
const page = (
  title: FinanceHelpKey, summary: FinanceHelpKey, ...controls: [FinanceHelpKey, FinanceHelpKey][]
): FinanceHelpPageContent => ({
  title, summary, groups: [group('here', controls.map(([term, text]) => ({ term, text, labels: {} })))],
})

export const payrollHelp = {
  employee: page(fin('employee.title'), fin('employee.intro'),
    [fin('employee.payslips'), fin('employee.codeHelp')], [pay('details.request'), pay('details.requestHelp')]),
  employeeReceipt: page(fin('employee.submit'), fin('employee.intro'),
    [fin('employee.previousSubmissions'), fin('employee.uncertain')]),
  ownPayslip: page(pay('payslip'), pay('ownSlipHelp'),
    [fin('employee.sendCode'), fin('employee.codeHelp')]),
  payroll: page(pay('payroll'), pay('nextStep.prepare'),
    [pay('approve'), pay('nextStep.approve')], [pay('finalize'), pay('confirmFinish')]),
  payRunStart: page(pay('startRun'), pay('employerHelp'), [pay('taxPayOn'), pay('taxPayHelp')]),
  payRun: page(pay('runs'), pay('nextStep.prepare'),
    [pay('approve'), pay('nextStep.approve')], [pay('finalize'), pay('confirmFinish')]),
  payRunCorrection: page(pay('correctRun'), pay('correctionHelp'), [pay('amount'), pay('adjustmentHelp')]),
  payEntry: page(pay('enterAmounts'), pay('manualHelp'), [pay('calculate'), pay('missingFacts')]),
  payAmountsImport: page(imports('amounts'), imports('limits'), [imports('map'), imports('mapError')]),
  payPeople: page(pay('people'), pay('memberSlipAccess'), [pay('payslipWorkerName'), pay('payslipNameHelp')]),
  payPerson: page(pay('contract'), pay('payslipNameHelp'), [pay('linkedMember'), pay('memberSlipAccess')]),
  payPeopleImport: page(imports('people'), imports('limits'), [imports('map'), imports('peopleMapping')]),
  staffPayslip: page(pay('payslip'), pay('payslipNameHelp'), [pay('linkedMember'), pay('memberSlipAccess')]),
  payTime: page(time('title'), time('missingManagerRates'), [time('import'), imports('hoursMapping')]),
  monthEnd: page(fin('cashReports.monthEnd'), fin('cashReports.accountantCoverage'),
    [fin('cashReports.monthlyPackage'), fin('cashReports.payrollSeparate')],
    [fin('cashReports.payrollPapers'), fin('cashReports.payrollPermission')]),
  compliance: page(fin('compliance.title'), fin('compliance.subtitle'),
    [fin('compliance.tabs.deadlines'), fin('compliance.deadlines.intro')],
    [fin('compliance.tabs.registers'), fin('compliance.registers.intro')]),
}
