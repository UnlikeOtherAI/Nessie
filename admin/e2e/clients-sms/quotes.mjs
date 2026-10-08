/** Illustrative final customer amounts, never provider rates or a tariff calculation. */
export const sampleQuote = (country, direction, amount) => ({
  id: 'sample-' + country + '-' + direction, amount, currency: 'EUR',
  expiresAt: '2099-01-01T00:00:00.000Z', organizationId: '66666666-6666-4666-8666-666666666666',
  country, numberType: 'mobile', direction, carrier: null, mcc: null, mnc: null,
})
