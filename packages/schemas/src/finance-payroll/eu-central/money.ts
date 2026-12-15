// All amounts inside the calculator are nonnegative integer minor units.
export function parseMoney(value: unknown): bigint | undefined {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(value)) return undefined;
  const [units, cents = ''] = value.split('.');
  return BigInt(units!) * 100n + BigInt(cents.padEnd(2, '0'));
}

export function formatMoney(value: bigint): string {
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
}

export const ceil = (value: bigint, divisor: bigint) => (value + divisor - 1n) / divisor;
export const min = (left: bigint, right: bigint) => left < right ? left : right;
export const max = (left: bigint, right: bigint) => left > right ? left : right;
export const halfUp = (amount: bigint, basisPoints: bigint) => (amount * basisPoints + 5000n) / 10000n;
export const total = (items: Amounts) => Object.values(items).reduce((sum, amount) => sum + amount, 0n);
export type Amounts = Record<string, bigint>;

function decimalComponents(items: Amounts) {
  return Object.fromEntries(Object.entries(items).map(([name, value]) => [name, formatMoney(value)]));
}

export function payslip(policyVersion: string, gross: bigint, tax: Amounts, employee: Amounts, employer: Amounts) {
  return {
    status: 'calculated' as const,
    gross: formatMoney(gross),
    net: formatMoney(gross - total(employee) - total(tax)),
    incomeTax: formatMoney(total(tax)),
    employeeContributions: formatMoney(total(employee)),
    employerContributions: formatMoney(total(employer)),
    components: {
      incomeTax: decimalComponents(tax),
      employeeContributions: decimalComponents(employee),
      employerContributions: decimalComponents(employer),
    },
    policyVersion,
  };
}

export const unsupported = (reason: string) => ({ status: 'unsupported' as const, reason });
