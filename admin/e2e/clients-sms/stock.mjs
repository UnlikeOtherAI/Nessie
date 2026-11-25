// Illustrative provider stock and final customer quotes used by both discovery and acquisition.
export const sampleStock = [
  { country: 'GB', numberType: 'mobile', prefix: '+44 7700 900', sms: true, voice: true, monthly: '5.50', segment: '0.046' },
  { country: 'DE', numberType: 'mobile', prefix: '+49 151 0000 0', sms: true, voice: true, monthly: '7.50', segment: '0.092' },
  { country: 'CZ', numberType: 'mobile', prefix: '+420 730 000 ', sms: true, voice: false, monthly: '8.50', segment: '0.069' },
  { country: 'CZ', numberType: 'national', prefix: '+420 910 000 ', sms: false, voice: true, monthly: '4.25' },
  { country: 'CZ', numberType: 'toll-free', prefix: '+420 800 000 ', sms: false, voice: true, monthly: '12.75' },
]

export const stockNumbers = ({ country, numberType, prefix, sms, voice }) => [789, 790, 791].map((suffix) => ({
  number: prefix + suffix, country, numberType, mobile: numberType === 'mobile', sms, voice,
  addressRequirements: country === 'CZ' && sms ? 'any' : country === 'DE' ? 'local' : 'none',
}))
