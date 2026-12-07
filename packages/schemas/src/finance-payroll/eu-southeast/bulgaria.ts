import type { z } from 'zod'
import type { euSoutheastPayrollSchemas } from './inputs.js'
import { cents, max, min, rate, result, unsupported } from './amounts.js'

type Input = z.infer<typeof euSoutheastPayrollSchemas.BG>

// Annex 1A, row 70, statutory qualification groups 1–9 (EUR cents).
const augustMinima = [93600n, 82600n, 77100n, 71600n, 62020n, 62020n, 66100n, 66100n, 62020n]

export function bulgaria(input: Input) {
  const gross = cents(input.gross)
  if (gross < 62020n) return unsupported('Below the 2026 full-time monthly minimum wage of EUR 620.20.')
  const august = input.payPeriod >= '2026-08'
  const floor = august ? augustMinima[input.occupationGroup - 1]! : 55066n
  const base = min(max(gross, floor), august ? 230000n : 211164n)
  const universal = input.pensionCoverage === 'universal-fund'
  const employee = {
    pension: rate(base, universal ? 658n : 878n), sicknessMaternity: rate(base, 140n),
    unemployment: rate(base, 40n), universalPension: rate(base, universal ? 220n : 0n), health: rate(base, 320n),
  }
  const employer = {
    pension: rate(base, universal ? 822n : 1102n), sicknessMaternity: rate(base, 210n),
    unemployment: rate(base, 60n), universalPension: rate(base, universal ? 280n : 0n), health: rate(base, 480n),
    occupationalAccident: rate(base, 40n),
  }
  // Published DОО tables group funds. Admit only where the itemised cents reproduce that liability.
  const employeeDoo = employee.pension + employee.sicknessMaternity + employee.unemployment
  const employerDoo = employer.pension + employer.sicknessMaternity + employer.unemployment
  const employerBps = universal ? 1092n : 1372n
  if (employeeDoo !== rate(base, universal ? 838n : 1058n) || employerDoo !== rate(base, employerBps)
    || employerDoo + employer.occupationalAccident !== rate(base, employerBps + 40n)) {
    return unsupported('Bulgarian social-insurance funds differ by a cent under grouped and itemised rounding.')
  }
  const taxable = gross - employeeDoo - employee.universalPension - employee.health
  return result(august ? 'BG-2026-08-v1' : 'BG-2026-01-v1', gross, 'advanceIncomeTax', rate(taxable, 1000n),
    employee, employer)
}
