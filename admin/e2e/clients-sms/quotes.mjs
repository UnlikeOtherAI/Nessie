/** Illustrative final customer amounts, never provider rates or a tariff calculation. */
export const sampleQuote = (country, direction, amount, numberType = 'mobile') => ({
  id: 'sample-' + country + '-' + numberType + '-' + direction, amount, currency: 'EUR',
  expiresAt: '2099-01-01T00:00:00.000Z', organizationId: '66666666-6666-4666-8666-666666666666',
  country, numberType, direction, carrier: null, mcc: null, mnc: null,
})
