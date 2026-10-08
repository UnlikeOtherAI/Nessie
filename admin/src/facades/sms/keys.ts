export const smsKeys = {
  all: ['sms'] as const,
  directory: (teamId?: string) => ['sms', 'directory', teamId ?? 'organisation'] as const,
  countries: ['sms', 'countries'] as const,
  country: (country: string) => ['sms', 'countries', country] as const,
  status: ['sms', 'status'] as const,
  candidates: (teamId: string, numberId: string) => ['sms', 'candidates', teamId, numberId] as const,
  inventory: (applicationId: string) => ['sms', 'inventory', applicationId] as const,
}
