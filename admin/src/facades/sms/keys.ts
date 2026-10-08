export const smsKeys = {
  all: ['sms'] as const,
  directory: (teamId?: string) => ['sms', 'directory', teamId ?? 'organisation'] as const,
  countries: ['sms', 'countries'] as const,
  inventory: (applicationId: string) => ['sms', 'inventory', applicationId] as const,
}
