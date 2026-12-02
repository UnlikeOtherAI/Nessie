// Mailbox connection cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const mailboxConnectionKeys = {
  list: ['mailbox-connections'] as const,
  editable: (connectionId: string) => ['mailbox-connections', connectionId, 'editable'] as const,
  recipients: (connectionId: string, source = 'mailbox') =>
    ['mailbox-connections', connectionId, 'transfer-recipients', source] as const,
  transfers: ['mailbox-connections', 'gmail-transfers'] as const,
  shareReview: (kind: string, id: string) => ['mailbox-connections', 'shares', kind, id] as const,
  shares: ['mailbox-connections', 'shares'] as const,
}
