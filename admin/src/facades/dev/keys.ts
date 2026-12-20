// Dev cache keys. The rules every keys.ts answers to are documented in
// src/lib/query-keys.ts and enforced by test/query-key-invariants.test.ts.

export const devKeys = {
  all: ['dev'] as const,
  /** Tickets with development work, for one team context and one view. */
  work: (context: string, view: 'open' | 'done') => ['dev', context, 'work', view] as const,
  workRoot: (context: string) => ['dev', context, 'work'] as const,
  ticket: (context: string, taskId: string) => ['dev', context, 'ticket', taskId] as const,
  sessionLog: (context: string, sessionId: string) => ['dev', context, 'session-log', sessionId] as const,
  t3Computers: (context: string) => ['dev', context, 'machines', 't3-connect'] as const,
  builderella: (context: string) => ['dev', context, 'builderella'] as const,
  builds: (context: string, id?: string) => ['dev', context, 'builds', id ?? 'active'] as const,
  machines: (context: string) => ['dev', context, 'machines'] as const,
  machineSettings: (context: string, machineId: string) => ['dev', context, 'machines', machineId, 'settings'] as const,
  placement: (context: string, taskId: string) => ['dev', context, 'placement', taskId] as const,
  environments: (context: string) => ['dev', context, 'environments'] as const,
  modelPreferences: (context: string) => ['dev', context, 'model-preferences'] as const,
}
