import { austrianPayslip } from './austria.js';
import { czechPayslip } from './czechia.js';
import { germanPayslip } from './germany.js';
import { parseMoney, unsupported } from './money.js';
import { euCentralPayrollProfiles, type PayrollProfile } from './profiles.js';
import { slovakPayslip } from './slovakia.js';

export { euCentralPayrollProfiles } from './profiles.js';
export type { Country, PayrollProfile } from './profiles.js';

function validationError(input: Record<string, unknown>, profile: PayrollProfile): string | undefined {
  const extra = Object.keys(input).find(key => !Object.hasOwn(profile, key));
  if (extra !== undefined) return `Unknown payroll field: ${extra}.`;
  for (const [key, field] of Object.entries(profile)) {
    if (!Object.hasOwn(input, key)) return `Missing ${key}. ${field.description}`;
    const value = input[key];
    switch (field.type) {
      case 'literal':
        if (value !== field.value) return `Unsupported ${key}. ${field.description}`;
        break;
      case 'boolean':
        if (typeof value !== 'boolean') return `Supply true or false for ${key}. ${field.description}`;
        break;
      case 'money': {
        const cents = parseMoney(value);
        if (cents === undefined || cents < parseMoney(field.minimum)! || cents > parseMoney(field.maximum)!) {
          return `${key} must be a decimal string between ${field.minimum} and ${field.maximum}.`;
        }
        if (field.wholeUnits && cents % 100n !== 0n) return `${key} must use whole currency units.`;
        break;
      }
      case 'date': {
        if (typeof value !== 'string' || !/^2026-\d{2}-\d{2}$/.test(value)) return field.description;
        const instant = new Date(value + 'T00:00:00Z');
        if (Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== value) return field.description;
        break;
      }
      case 'month':
        if (typeof input.payDate !== 'string' || value !== input.payDate.slice(0, 7)) return field.description;
        break;
    }
  }
}

export function calculateEuCentralPayroll(input: unknown) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return unsupported('Supply a payroll object.');
  const fields = input as Record<string, unknown>;
  const country = fields.country;
  if (country !== 'AT' && country !== 'CZ' && country !== 'DE' && country !== 'SK') {
    return unsupported('Country must be AT, CZ, DE or SK.');
  }
  const error = validationError(fields, euCentralPayrollProfiles[country]);
  if (error) return unsupported(error);
  const gross = parseMoney(fields.gross)!;
  switch (country) {
    case 'AT':
      if (fields.payPeriod === '2026-11') return unsupported('November e-card service fee payroll is outside this policy.');
      return austrianPayslip(gross);
    case 'CZ': {
      const priorBase = parseMoney(fields.priorSocialBase)!;
      if (fields.payPeriod === '2026-01' && priorBase !== 0n) return unsupported('January requires a zero prior social base.');
      return czechPayslip(gross, priorBase, fields.basicAllowanceClaimed === true);
    }
    case 'DE':
      return germanPayslip(gross);
    case 'SK':
      return slovakPayslip(gross, fields.basicAllowanceClaimed === true);
  }
}
