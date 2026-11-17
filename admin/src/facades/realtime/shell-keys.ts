export const shellKeys = {
  all: ['shell'] as const,
  carrier: ['shell', 'attention-carrier'] as const,
  attention: (generation: string | null) => ['shell', 'attention', generation] as const,
  directory: (generation: string | null) => ['shell', 'directory', generation] as const,
}

// Attention/session seam (tranche B): carry the full sessionMe: MeResponse from
// buildMeResponse with the request UOA scope. Seed authKeys.me in the session
// QueryClient and call applyMeResponse there; a per-team cache write alone does
// not refresh FocusModeProvider or cross-device preferences. Billing access
// likewise seeds billingKeys.access(user, org, team, session) in both clients.
// Only after that bridge is mounted can B remove its 60-second fallbacks.
