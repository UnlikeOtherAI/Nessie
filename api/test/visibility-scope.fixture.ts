import assert from 'node:assert/strict'

type ScopeTeam = { guestSetups: Array<{ userId: string }> }
type ScopeProject = { id: string; organizationId: string; teamId: string | null; team: ScopeTeam | null
  teams: Array<{ id: string } & ScopeTeam>; members: Array<{ userId: string }> }

export type ScopeChannel = {
  id: string
  organizationId: string
  projectId: string | null
  project: ScopeProject | null
  teamId: string | null
  team: ScopeTeam
  systemChannelType: string | null
  visibility: string
  members: Array<{ userId: string }>
  type: string
  deletedAt: Date | null
  dashboardId: string | null
  agentMailbox: Record<string, unknown> | null
}

/** A team nobody is a guest of, as the team filter asks about it. */
export const teamWithoutGuests: ScopeTeam = { guestSetups: [] }

export const makeScopeProject = (scope: { organizationId: string; teamId: string },
  overrides: Partial<ScopeProject> = {}): ScopeProject => ({
  id: 'scope-project', ...scope, team: teamWithoutGuests, teams: [], members: [], ...overrides })

export const makeScopeChannel = (scope: { organizationId: string; teamId: string },
  overrides: Partial<ScopeChannel> = {}): ScopeChannel => ({
  id: 'scope-channel', organizationId: scope.organizationId, projectId: 'scope-project',
  project: makeScopeProject(scope), team: teamWithoutGuests,
  teamId: scope.teamId, systemChannelType: null, visibility: 'private', members: [], type: 'standard',
  deletedAt: null, dashboardId: null, agentMailbox: null, ...overrides,
})

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null

/** Approval/channel audience queries use direct relations as well as explicit `is`, `some` and `none`. */
const matchesValue = (value: unknown, condition: unknown): boolean => {
  const filter = record(condition)
  if (!filter) return value === condition
  if (Object.hasOwn(filter, 'path')) {
    assert.deepEqual(Object.keys(filter).sort(), ['equals', 'path'])
    assert.deepEqual(filter.path, ['templateId'])
    return record(value)?.templateId === filter.equals
  }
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
  if (Object.hasOwn(filter, 'none')) {
    assert.deepEqual(Object.keys(filter), ['none'])
    return Array.isArray(value) && !value.some(row => matchesVisibilityWhere(row, filter.none))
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
