import { halfUp, max, min, payslip, total } from './money.js';

function taxAdvance(taxable: bigint) {
  // The financial administration rounds each progressive slice independently.
  const slice = (lower: bigint, upper: bigint) => max(0n, min(taxable, upper) - lower);
  return halfUp(slice(0n, 366528n), 1900n)
    + halfUp(slice(366528n, 502910n), 2500n)
    + halfUp(slice(502910n, 625086n), 3000n)
    + halfUp(max(0n, taxable - 625086n), 3500n);
}

export function slovakPayslip(gross: bigint, allowance: boolean) {
  const base = min(gross, 1676400n);
  // Social insurance rounds each fund down before summing. Accident and
  // statutory health insurance use the uncapped actual assessment base.
  const social = (rate: bigint) => base * rate / 10000n;
  const employee = {
    sickness: social(140n), retirement: social(400n), disability: social(300n),
    unemployment: social(100n), healthInsurance: gross * 5n / 100n,
  };
  const employer = {
    sickness: social(140n), retirement: social(1400n), disability: social(300n),
    unemployment: social(50n), shortTimeSupport: social(50n), guarantee: social(25n),
    solidarityReserve: social(475n), accident: gross * 8n / 1000n, healthInsurance: gross * 11n / 100n,
  };
  const taxable = gross - total(employee) - (allowance ? 49723n : 0n);
  return payslip('SK-2026-STANDARD', gross, { wageTaxAdvance: taxAdvance(taxable) }, employee, employer);
}
