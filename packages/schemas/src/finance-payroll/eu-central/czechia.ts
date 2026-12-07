import { ceil, max, min, payslip } from './money.js';

export function czechPayslip(gross: bigint, priorSocialBase: bigint, allowance: boolean) {
  const crowns = gross / 100n;
  const socialBase = min(crowns, 2350416n - priorSocialBase / 100n);
  const social = (rate: bigint) => 100n * ceil(socialBase * rate, 10000n);
  const healthTotal = ceil(crowns * 135n, 1000n);
  const healthEmployee = ceil(healthTotal, 3n);

  const roundedBase = ceil(crowns, 100n) * 100n;
  const firstBand = min(roundedBase, 146901n);
  const tax = ceil(firstBand * 15n + (roundedBase - firstBand) * 23n, 100n);
  const advance = max(0n, tax - (allowance ? 2570n : 0n)) * 100n;
  return payslip('CZ-2026-STANDARD', gross, { wageTaxAdvance: advance },
    { socialSecurity: social(710n), healthInsurance: healthEmployee * 100n },
    { socialSecurity: social(2480n), healthInsurance: (healthTotal - healthEmployee) * 100n });
}
