import { ceil, halfUp, payslip } from './money.js';

// BMF PAP 12.11.2025, monthly class I. The admitted wage range is wholly in
// the second progressive tariff zone, below both insurance ceilings and Soli.
export function germanPayslip(gross: bigint) {
  const annualGross = 12n * gross;
  const pensionAllowance = annualGross * 930n / 10000n;
  // PAP uses reduced KV (7%) plus half TK Zusatzbeitrag (1.345%) and care (2.4%).
  const healthCareAllowance = annualGross * 10745n / 100000n;
  // MVSPHB cannot improve this amount: KV/PV exceeds the EUR 1,900 ceiling.
  const allowanceEuros = ceil(pensionAllowance + healthCareAllowance, 100n);
  const taxableEuros = annualGross / 100n - 1230n - 36n - allowanceEuros;
  const offset = taxableEuros - 17799n;
  // (173.10 * z + 2397) * z + 1034.87, z = offset / 10000.
  const scale = 10000n;
  const tariffCents = (17310n * offset + 239700n * scale) * offset + 103487n * scale * scale;
  const annualTaxEuros = tariffCents / (100n * scale * scale);
  const shared = {
    healthInsurance: halfUp(gross, 730n),
    healthSupplement: (gross * 1345n + 50000n) / 100000n,
    pension: halfUp(gross, 930n),
    unemployment: halfUp(gross, 130n),
  };
  return payslip('DE-2026-PAP-2025-11-12-TK', gross,
    { wageTax: annualTaxEuros * 100n / 12n, solidaritySurcharge: 0n },
    { ...shared, longTermCare: halfUp(gross, 240n) },
    {
      ...shared, longTermCare: halfUp(gross, 180n),
      sicknessLevyU1: halfUp(gross, 210n), maternityLevyU2: halfUp(gross, 44n), insolvencyLevy: halfUp(gross, 15n),
    });
}
