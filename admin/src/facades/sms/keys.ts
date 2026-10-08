export const smsKeys = {
  all: ['sms'] as const,
  directory: (teamId?: string) => ['sms', 'directory', teamId ?? 'organisation'] as const,
  eligibility: (businessId: string) => ['sms', 'eligibility', businessId] as const,
  inventory: (applicationId: string) => ['sms', 'inventory', applicationId] as const,
}
