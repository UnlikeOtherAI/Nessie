// Company email signature cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const emailSignatureKeys = {
  all: ['email-signature'] as const,
  overview: ['email-signature', 'overview'] as const,
  catalogs: ['email-signature', 'catalog'] as const,
  catalog: (organizationId?: string, teamId?: string | null, userId?: string) =>
    ['email-signature', 'catalog', organizationId, teamId, userId] as const,
  values: (userId: string) => ['email-signature', 'values', userId] as const,
  mailboxes: ['email-signature', 'mailbox'] as const,
  mailbox: (accountId: string) => ['email-signature', 'mailbox', accountId] as const,
}
