// Illustrative provider stock and final customer quotes used by both discovery and acquisition.
export const sampleStock = [
  { country: 'GB', numberType: 'mobile', prefix: '+44 7700 900', sms: true, voice: true, monthly: '5.50', segment: '0.046' },
  { country: 'DE', numberType: 'mobile', prefix: '+49 151 0000 0', sms: true, voice: true, monthly: '7.50', segment: '0.092' },
  { country: 'CZ', numberType: 'mobile', prefix: '+420 730 000 ', sms: true, voice: false, monthly: '8.50', segment: '0.069' },
  { country: 'CZ', numberType: 'national', prefix: '+420 910 000 ', sms: false, voice: true, monthly: '4.25' },
  { country: 'CZ', numberType: 'toll-free', prefix: '+420 800 000 ', sms: false, voice: true, monthly: '12.75' },
  { country: 'SE', numberType: 'national', prefix: '+46 10 000 ', sms: false, voice: true, monthly: '4.00' },
  { country: 'FR', numberType: 'local', prefix: '+33 1 000 ', sms: false, voice: null, monthly: '4.00', addressPolicy: 'unknown' },
  { country: 'AT', numberType: 'local', prefix: '+43 1 000 ', sms: false, voice: true, monthly: '3.00', addressPolicy: 'domestic' },
  { country: 'NL', numberType: 'mobile', prefix: '+31 6 0000 ', sms: true, voice: false, monthly: '5.00', segment: '0.042' },
  { country: 'NL', numberType: 'mobile', prefix: '+31 6 0010 ', sms: false, voice: true, monthly: '5.00', addressPolicy: 'domestic' },
  { country: 'NL', numberType: 'local', prefix: '+31 20 000 ', sms: false, voice: true, monthly: '4.00', addressPolicy: 'domestic' },
  { country: 'SK', numberType: 'mobile', prefix: '+421 900 000 ', sms: true, voice: true, monthly: '5.00', segment: '0.042', count: 12 },
  { country: 'SK', numberType: 'local', prefix: '+421 2 000 ', sms: false, voice: true, monthly: '4.00' },
  { country: 'SK', numberType: 'national', prefix: '+421 8 000 ', sms: false, voice: true, monthly: '4.00' },
  { country: 'SK', numberType: 'toll-free', prefix: '+421 800 000 ', sms: false, voice: true, monthly: '9.00' },
]

export const stockAddressPolicy = ({ country, addressPolicy }) => addressPolicy ?? (country === 'DE' ? 'domestic' : 'worldwide')

export const stockNumbers = (stock) => Array.from({ length: stock.count ?? 3 }, (_, index) => ({
  number: stock.prefix + (789 + index), country: stock.country, numberType: stock.numberType,
  mobile: stock.numberType === 'mobile', sms: stock.sms, voice: stock.voice,
  addressRequirements: stockAddressPolicy(stock) === 'domestic' ? 'local' : stock.country === 'CZ' && stock.sms ? 'any' : 'none',
}))
