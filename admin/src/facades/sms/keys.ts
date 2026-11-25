export const smsKeys = {
  all: ['sms'] as const,
  directory: (teamId?: string) => ['sms', 'directory', teamId ?? 'organisation'] as const,
  countries: ['sms', 'countries'] as const,
  countryChoices: (country: string) => ['sms', 'country-choices', country] as const,
  country: (country: string, type = 'mobile') => ['sms', 'countries', country, type] as const,
  offers: (country: string) => ['sms', 'offers', country] as const,
  status: ['sms', 'status'] as const,
  candidates: (teamId: string, numberId: string) => ['sms', 'candidates', teamId, numberId] as const,
  ownerCandidates: (teamId: string | null) => ['sms', 'owner-candidates', teamId] as const,
  /** Outside `all`: every read is a new sample of the provider's numbers, so it is read again only on request. */
  inventory: (applicationId: string, digits = '', allowCalls = false) =>
    ['sms-inventory', applicationId, digits, allowCalls] as const,
  payment: (generation: string, operationId: string) => ['sms', 'payment', generation, operationId] as const,
  /** Outside `all`: a register's answer does not change when Nessie's SMS state does. */
  register: (country: string, number: string) => ['sms-register', country, number] as const,
  prepaid: (generation: string, teamId: string, numberId: string) =>
    ['sms', 'prepaid', generation, teamId, numberId] as const,
}
