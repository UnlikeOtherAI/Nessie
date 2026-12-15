// Agent-access cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const agentAccessKeys = {
  all: ['agent-access'] as const,
  // A program's sign-in request (OAuth), looked up by its id from the consent
  // link. Under the family root for the same reason the pairing code is.
  authorization: (requestId: string) => ['agent-access', 'authorization', requestId] as const,
  authorizationAll: ['agent-access', 'authorization'] as const,
  // An approval this person left part-way. Under the authorization root, so
  // every step that changes it refreshes it too.
  authorizationInProgress: ['agent-access', 'authorization', 'in-progress'] as const,
  credentials: ['agent-access', 'credentials'] as const,
  credentialInheritance: ['agent-access', 'credentials', 'inheritance'] as const,
  // One credential's mailboxes as its owner sees them in a team. Under the
  // credentials root, so a revoke refreshes it with the list.
  credentialMailboxes: (credentialId: string, teamId: string) =>
    ['agent-access', 'credentials', credentialId, 'mailboxes', teamId] as const,
  credentialT3LaunchGrants: (credentialId: string, teamId: string | undefined) =>
    ['agent-access', 'credentials', credentialId, 't3-launch-grants', teamId] as const,
  // The mailboxes a person may choose for one decision in one team.
  mailboxChoicesAll: ['agent-access', 'mailboxes'] as const,
  mailboxChoices: (teamId: string, requestKey: string) =>
    ['agent-access', 'mailboxes', teamId, requestKey] as const,
  // The organisation-wide list is a different question with a different
  // audience, so it is its own member rather than a parameter on the personal
  // one — a revoke invalidates both through the family root.
  orgCredentials: ['agent-access', 'org-credentials'] as const,
  // The pending lookup is per pairing code, and the root above is what a
  // decision invalidates — so a code's own entry sits under it rather than
  // beside it.
  pending: (code: string) => ['agent-access', 'pending', code] as const,
  pendingAll: ['agent-access', 'pending'] as const,
}
