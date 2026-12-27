// Executor cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const executorKeys = {
  all: ['executors'] as const,
  navigation: ['executors', 'navigation'] as const,
  index: ['executors', 'index'] as const,
  project: (projectId: string) => ['executors', 'project', projectId] as const,
  sharing: (executorId: string, teamId?: string, accessVersion?: string) =>
    ['executors', executorId, 'sharing', teamId ?? 'none', ...(accessVersion ? [accessVersion] : [])] as const,
  sharingUpdate: ['executors', 'sharing-update'] as const,
  attention: ['executors', 'attention'] as const,
  detail: (executorId: string) => ['executors', executorId] as const,
  monitor: (executorId: string) => ['executors', executorId, 'monitor'] as const,
  access: (executorId?: string) =>
    ['executors', executorId ?? 'none', 'access'] as const,
  accessChange: (accessChangeId?: string) =>
    ['executors', 'access-change', accessChangeId ?? 'none'] as const,
  /** The coding sessions open on one machine, for its administrators. */
  codingSessions: (executorId: string) => ['executors', executorId, 'coding-sessions'] as const,
  sessionView: (executorId: string, sessionId: string) => ['executors', executorId, 'session-view', sessionId] as const,
  sessionTranscript: (executorId: string, sessionId: string) =>
    ['executors', executorId, 'session-view', sessionId, 'transcript'] as const,
  sessionAction: (executorId: string, sessionId: string, id?: string) =>
    ['executors', executorId, 'session-view', sessionId, 'action', id] as const,
  /** What Dev's New session may offer on one computer, for its pairing owner. */
  sessionStartOptions: (executorId: string) => ['executors', executorId, 'session-start-options'] as const,
  /** Where one New session request stands. */
  sessionStart: (executorId: string, id?: string) => ['executors', executorId, 'session-start', id ?? 'none'] as const,
  /** Dev's cross-machine list of the coding work this reader may watch. */
  devTasks: () => ['executors', 'dev-tasks'] as const,
  /** Which kinds of session Dev lists on this install. */
  devFeatures: (context: string) => ['executors', 'dev-features', context] as const,
  catalogs: ['executors', 'session-catalog'] as const,
  t3Catalog: (context: string, executorId: string, environmentId: string, view: string, threadId?: string) =>
    ['executors', 'session-catalog', context, 't3', executorId, environmentId, view, threadId ?? 'all'] as const,
  retained: (context: string, executorId: string) => ['executors', 'retained-import', context, executorId] as const,
  executionIssuers: (context: string, executorId: string) => ['executors', 'execution-issuer', context, executorId] as const,
  executionIssuer: (context: string, executorId: string, kind: string) =>
    ['executors', 'execution-issuer', context, executorId, kind] as const,
  retainedRead: (context: string, executorId: string, kind: string, id?: string) =>
    ['executors', 'retained-import', context, executorId, kind, id ?? 'list'] as const,
  catalog: (context: string, source: string, executorId?: string) =>
    ['executors', 'session-catalog', context, source, executorId ?? 'all'] as const,
  /** The host sessions the viewer may open, on one machine or on every one. */
  hostSessions: (executorId?: string) => ['executors', 'host-sessions', executorId ?? 'all'] as const,
  /** Who a session's owner shared its view with. */
  sessionShares: (executorId: string, sessionId: string) =>
    ['executors', executorId, 'session', sessionId, 'shares'] as const,
  /** The viewer's own conversation leases in one thread (the composer indicator). */
  conversationLeases: (threadId?: string) =>
    ['executors', 'conversation-leases', threadId ?? 'none'] as const,
  /** Every live lease on one machine, for its administrators. */
  machineLeases: (executorId: string) => ['executors', executorId, 'leases'] as const,
  myWorkspaceReviews: ['executors', 'workspace-reviews', 'mine'] as const,
  /** One computer's document sync, as this reader is answered. */
  folderSync: (executorId: string) => ['executors', executorId, 'folder-sync'] as const,
  /** The reader's own computers in the team that sync documents (the Documents doorway). */
  folderSyncComputers: ['executors', 'folder-sync', 'mine'] as const,
  /** How many computers the reader set up themselves, whichever page of the list is on screen. */
  ownCount: ['executors', 'own-count'] as const,
  /** Running sessions the reader can open, counted per computer for the Computers list. */
  runningSessions: ['executors', 'running-sessions'] as const,
  pairingOptions: ['executors', 'pairing-options'] as const,
  pairingOutcome: (pairingId: string | null) => ['executors', 'pairing-outcome', pairingId ?? 'none'] as const,
  pairingStatus: (executorId: string | null) =>
    ['executors', executorId ?? 'none', 'pairing-status'] as const,
  pairing: (executorId?: string) =>
    ['executors', executorId ?? 'none', 'pairing'] as const,
  workspacePromotion: (promotionId?: string) =>
    ['executors', 'workspace-promotion', promotionId ?? 'none'] as const,
  workspaceReviews: (executorId?: string) =>
    ['executors', executorId ?? 'none', 'workspace-reviews'] as const,
  localT3SessionsRoot: (generation: string) =>
    ['executors', 'local-t3-sessions', generation] as const,
  localT3Sessions: (generation: string, executorId?: string) =>
    ['executors', 'local-t3-sessions', generation, executorId ?? 'all'] as const,
  localT3SessionDetail: (generation: string, executorId: string, sessionId: string) =>
    ['executors', executorId, 'local-t3-session-detail', generation, sessionId] as const,
}
