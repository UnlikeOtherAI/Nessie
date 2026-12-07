/** A staff-declared payroll document name and the employer's stable pay number. */
export function payrollPersonLabel(person: { employeeNumber: string; payslipName?: string | null }) {
  return person.payslipName ? person.payslipName + ' · ' + person.employeeNumber : person.employeeNumber
}
