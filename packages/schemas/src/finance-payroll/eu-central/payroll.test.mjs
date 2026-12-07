import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateEuCentralPayroll, euCentralPayrollProfiles } from './index.js';

const regular = {
  payDate: '2026-06-30', payPeriod: '2026-06', domesticEmploymentOnly: true, ordinaryEmployment: true,
  onlyCashSalary: true, noPayrollAdjustments: true,
};
const fixtures = {
  DE: {
    ...regular, country: 'DE', gross: '3000', currency: 'EUR', workState: 'BY', taxClass: 'I',
    childlessAge24To59: true, noChurchTax: true, noTaxAdjustments: true, healthFund: 'TK',
    standardSocialInsurance: true, employerLevies: 'TK_STANDARD_U1',
  },
  AT: {
    ...regular, country: 'AT', gross: '3000', currency: 'EUR', workState: 'Salzburg',
    withholdingMethod: 'BMF_813B', ordinarySalariedEmployee: true, noAdditionalRelief: true,
    severanceContributionsDue: true, standardEmployerLevies: true, soleEmployeeAtEstablishment: true,
  },
  CZ: {
    ...regular, country: 'CZ', gross: '45810', currency: 'CZK', priorSocialBase: '0',
    basicAllowanceClaimed: true, noOtherTaxCredits: true, standardInsurance: true, soleEmployeeInRateGroup: true,
  },
  SK: {
    ...regular, country: 'SK', gross: '2000', currency: 'EUR', basicAllowanceClaimed: true,
    noOtherTaxCredits: true, standardInsurance: true, employerFunds: true,
  },
};

function calculated(country, overrides = {}) {
  const result = calculateEuCentralPayroll({ ...fixtures[country], ...overrides });
  assert.equal(result.status, 'calculated', result.reason);
  const cents = value => {
    assert.match(value, /^\d+\.\d{2}$/);
    return BigInt(value.replace('.', ''));
  };
  for (const group of ['incomeTax', 'employeeContributions', 'employerContributions']) {
    const sum = Object.values(result.components[group]).reduce((value, amount) => value + cents(amount), 0n);
    assert.equal(sum, cents(result[group]));
  }
  assert.equal(cents(result.net), cents(result.gross) - cents(result.employeeContributions) - cents(result.incomeTax));
  assert.ok(result.policyVersion.startsWith(country + '-2026'));
  return result;
}

function rejects(input) {
  const result = calculateEuCentralPayroll(input);
  assert.deepEqual(Object.keys(result).sort(), ['reason', 'status']);
  assert.equal(result.status, 'unsupported');
  assert.ok(result.reason);
}

test('DE BMF calculator withholding and TK monthly contributions', () => {
  const de = calculated('DE');
  assert.deepEqual([de.net, de.employeeContributions, de.employerContributions], ['2056.74', '649.35', '712.05']);
  assert.deepEqual(de.components.employerContributions, {
    healthInsurance: '219.00', healthSupplement: '40.35', pension: '279.00', unemployment: '39.00',
    longTermCare: '54.00', sicknessLevyU1: '63.00', maternityLevyU2: '13.20', insolvencyLevy: '4.50',
  });
  for (const [gross, tax] of [['2500', '188.00'], ['3000', '293.91'], ['3321.45', '365.58'], ['5500', '923.33']]) {
    assert.deepEqual(calculated('DE', { gross }).components.incomeTax, { wageTax: tax, solidaritySurcharge: '0.00' });
  }
});

test('AT WKO ordinary salary and Salzburg employer charges', () => {
  const at = calculated('AT');
  assert.deepEqual([at.incomeTax, at.employeeContributions, at.net], ['283.82', '542.10', '2174.08']);
  assert.deepEqual(at.components.employerContributions, {
    socialInsuranceIncludingHousingAndInsolvency: '629.40', severanceFund: '45.90', familyAllowanceFund: '111.00',
    chamberSurchargeSalzburg: '10.50', municipalTax: '90.00',
  });
  assert.equal(at.employerContributions, '886.80');
  // Ministry calculator with employer DZ and BV enabled.
  for (const [gross, net, employee, employer] of [
    ['1520', '1290.18', '229.82', '449.32'], ['1720', '1437.13', '260.06', '508.44'],
    ['2225.01', '1759.99', '358.67', '657.72'], ['2500', '1903.95', '428.00', '739.00'],
  ]) {
    const result = calculated('AT', { gross });
    assert.deepEqual([result.net, result.employeeContributions, result.employerContributions], [net, employee, employer]);
  }
});

test('CZ financial administration tax examples, basic credit, insurance and annual cap', () => {
  assert.equal(calculated('CZ', { basicAllowanceClaimed: false }).incomeTax, '6885.00');
  assert.equal(calculated('CZ', { gross: '165615', basicAllowanceClaimed: false }).incomeTax, '26359.00');
  const cz = calculated('CZ');
  assert.deepEqual([cz.incomeTax, cz.net, cz.employerContributions], ['4315.00', '36180.00', '15484.00']);
  assert.deepEqual(cz.components.employeeContributions, { socialSecurity: '3253.00', healthInsurance: '2062.00' });
  assert.deepEqual(cz.components.employerContributions, { socialSecurity: '11361.00', healthInsurance: '4123.00' });
  const capped = calculated('CZ', { priorSocialBase: '2350415' });
  assert.deepEqual(capped.components.employeeContributions, { socialSecurity: '1.00', healthInsurance: '2062.00' });
  assert.equal(calculated('CZ', { priorSocialBase: '2350416' }).components.employerContributions.socialSecurity, '0.00');
});

test('SK basic allowance, band rounding, published social limits and uncapped accident and health', () => {
  const sk = calculated('SK');
  assert.deepEqual([sk.net, sk.incomeTax, sk.employeeContributions, sk.employerContributions],
    ['1481.19', '230.81', '288.00', '724.00']);
  // This gross produces the tax authority's EUR 6,000 monthly taxable base.
  assert.equal(calculated('SK', { gross: '7009.32', basicAllowanceClaimed: false }).incomeTax, '1328.63');
  const atCap = calculated('SK', { gross: '16764' });
  assert.deepEqual(atCap.components.employerContributions, {
    sickness: '234.69', retirement: '2346.96', disability: '502.92', unemployment: '83.82', shortTimeSupport: '83.82',
    guarantee: '41.91', solidarityReserve: '796.29', accident: '134.11', healthInsurance: '1844.04',
  });
  assert.equal(atCap.incomeTax, '4064.56');
  assert.equal(atCap.employeeContributions, '2414.01');
  const above = calculated('SK', { gross: '16765' }).components.employerContributions;
  assert.deepEqual(above, { ...atCap.components.employerContributions, accident: '134.12', healthInsurance: '1844.15' });
});

test('missing declarations, wrong types and unsupported cases return a reason alone', () => {
  for (const [country, example] of Object.entries(fixtures)) {
    assert.deepEqual(Object.keys(example).sort(), Object.keys(euCentralPayrollProfiles[country]).sort());
    for (const key of Object.keys(example)) {
      const missing = { ...example };
      delete missing[key];
      rejects(missing);
    }
    for (const patch of [
      { gross: 3000 }, { gross: '3000.001' }, { gross: '2e3' }, { payDate: '2026-02-30', payPeriod: '2026-02' },
      { payDate: '2027-06-30', payPeriod: '2027-06' }, { payPeriod: '2026-05' }, { noPayrollAdjustments: false },
      { bonus: '20.00' }, { currency: 'USD' },
    ]) rejects({ ...example, ...patch });
  }
  rejects({ ...fixtures.AT, payDate: '2026-11-30', payPeriod: '2026-11' });
  rejects({ ...fixtures.AT, workState: 'Wien' });
  rejects({ ...fixtures.DE, taxClass: 'II' });
  rejects({ ...fixtures.DE, gross: '2000' });
  rejects({ ...fixtures.SK, basicAllowanceClaimed: 'false' });
  rejects({ ...fixtures.CZ, gross: '35000.01' });
  rejects({ ...fixtures.CZ, priorSocialBase: '1', payPeriod: '2026-01', payDate: '2026-01-31' });
  for (const invalid of [null, [], {}, false]) rejects(invalid);
});
