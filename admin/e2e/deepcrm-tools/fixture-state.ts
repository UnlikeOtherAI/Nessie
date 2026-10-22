export type FixtureCall = { body?: unknown; method: string; path: string }

export type Row = { id: string; name: string; access: 'standard' | 'explicit'; description: string }
export type TeamState = {
  index: number
  teamId: string
  teamName: string
  instanceId: string
  groups: Array<{ id: string; label: string; rows: Row[] }>
}

export type AgentState = {
  record: Record<string, unknown>
  /** `Agent.toolPolicy`: `false` switches a standard row off; `true` beside a grant marks an explicit one. */
  policy: Record<string, boolean>
  /** Explicit rows' grants: `current` is exposed; `stale` exists but DeepCRM changed the tool since. */
  grants: Map<string, 'current' | 'stale'>
}

