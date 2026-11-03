import assert from 'node:assert/strict'

export type ScopeChannel = {
  id: string
  organizationId: string
  projectId: string | null
  project: { id: string; organizationId: string; teamId: string | null; teams: Array<{ id: string }> } | null
  teamId: string | null
  systemChannelType: string | null
  visibility: string
  members: Array<{ userId: string }>
  type: string
  deletedAt: Date | null
  dashboardId: string | null
  agentMailbox: Record<string, unknown> | null
}

export const makeScopeChannel = (scope: { organizationId: string; teamId: string },
  overrides: Partial<ScopeChannel> = {}): ScopeChannel => ({
  id: 'scope-channel', organizationId: scope.organizationId, projectId: 'scope-project',
  project: { id: 'scope-project', organizationId: scope.organizationId, teamId: scope.teamId, teams: [] },
  teamId: scope.teamId, systemChannelType: null, visibility: 'private', members: [], type: 'standard',
  deletedAt: null, dashboardId: null, agentMailbox: null, ...overrides,
})

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null

/** Approval/channel audience queries use direct relations as well as explicit `is` and `some`. */
const matchesValue = (value: unknown, condition: unknown): boolean => {
  const filter = record(condition)
  if (!filter) return value === condition
  if (Object.hasOwn(filter, 'is')) {
    assert.deepEqual(Object.keys(filter), ['is'])
    return filter.is === null ? value === null : matchesVisibilityWhere(value, filter.is)
  }
  if (Object.hasOwn(filter, 'isNot')) {
    assert.deepEqual(Object.keys(filter), ['isNot'])
    return filter.isNot === null ? value !== null && value !== undefined
      : value === null || value === undefined || !matchesVisibilityWhere(value, filter.isNot)
  }
  if (Object.hasOwn(filter, 'some')) {
    assert.deepEqual(Object.keys(filter), ['some'])
    return Array.isArray(value) && value.some(row => matchesVisibilityWhere(row, filter.some))
  }
  if (Object.hasOwn(filter, 'not')) {
    assert.deepEqual(Object.keys(filter), ['not'])
    return value !== null && value !== undefined && !matchesValue(value, filter.not)
  }
  if (value === null || value === undefined) return false
  assert.ok(record(value), `Unmodelled visibility scalar filter: ${Object.keys(filter).join(',')}`)
  return matchesVisibilityWhere(value, filter)
}

export const matchesVisibilityWhere = (value: unknown, where: unknown): boolean => {
  const row = record(value)
  const filter = record(where)
  assert.ok(filter, 'a visibility query must be an object')
  if (!row) return false
  return Object.entries(filter).every(([key, condition]) => {
    if (condition === undefined) return true
    if (key === 'AND' || key === 'OR') {
      const clauses = Array.isArray(condition) ? condition : [condition]
      return key === 'AND' ? clauses.every(clause => matchesVisibilityWhere(row, clause))
        : clauses.some(clause => matchesVisibilityWhere(row, clause))
    }
    assert.notEqual(key, 'NOT', 'model SQL NULL semantics before adding NOT to this visibility fake')
    return Object.hasOwn(row, key) && matchesValue(row[key], condition)
  })
}
