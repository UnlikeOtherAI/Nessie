import { halfUp, max, payslip } from './money.js';

// BMF LStR Rz 813b and Rz 1406. The expenses allowance is already
// included in these monthly deductions. The fourth zone covers our upper bound.
function monthlyWageTax(wage: bigint) {
  const transportCredit = 4133n;
  if (wage <= 113925n) return 0n;
  if (wage <= 184367n) return max(0n, halfUp(wage, 2000n) - 22785n - transportCredit);
  if (wage <= 304917n) return halfUp(wage, 3000n) - 41222n - transportCredit;
  return halfUp(wage, 4000n) - 71713n - transportCredit;
}

export function austrianPayslip(gross: bigint) {
  let employeeUnemployment = 295n;
  if (gross <= 222500n) employeeUnemployment = 0n;
  else if (gross <= 242700n) employeeUnemployment = 100n;
  else if (gross <= 263000n) employeeUnemployment = 200n;

  const socialInsurance = halfUp(gross, 1512n + employeeUnemployment);
  const wageTax = monthlyWageTax(gross - socialInsurance);
  const employee = { socialInsuranceIncludingChamberAndHousing: socialInsurance };
  return payslip('AT-2026-LSTR-813B-SALZBURG', gross, { wageTax }, employee, {
    socialInsuranceIncludingHousingAndInsolvency: halfUp(gross, 2098n),
    severanceFund: halfUp(gross, 153n),
    familyAllowanceFund: halfUp(gross, 370n),
    chamberSurchargeSalzburg: halfUp(gross, 35n),
    municipalTax: halfUp(gross, 300n),
  });
}
