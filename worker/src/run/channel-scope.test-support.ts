import assert from 'node:assert/strict'

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null

/** Only the logical, relation and scalar operators used by channel scope queries. */
const matchesField = (value: unknown, condition: unknown): boolean => {
  const filter = record(condition)
  if (!filter) return value === condition
  return Object.entries(filter).every(([operator, operand]) => {
    switch (operator) {
      case 'is': return operand === null ? value === null : matchesScopeWhere(value, operand)
      case 'some': return Array.isArray(value) && value.some(row => matchesScopeWhere(row, operand))
      case 'none': return Array.isArray(value) && !value.some(row => matchesScopeWhere(row, operand))
      case 'equals': return value === operand
      // Prisma's SQL `<>` does not admit a NULL scalar. The caller must include its explicit NULL arm.
      case 'not': return value !== null && value !== undefined && !matchesField(value, operand)
      case 'in': assert.ok(Array.isArray(operand)); return operand.includes(value)
      case 'contains': {
        assert.equal(typeof operand, 'string')
        if (typeof value !== 'string') return false
        return filter.mode === 'insensitive'
          ? value.toLowerCase().includes(String(operand).toLowerCase()) : value.includes(String(operand))
      }
      case 'mode':
        assert.equal(operand, 'insensitive')
        assert.equal(typeof filter.contains, 'string')
        return true
      default: throw new Error(`Unmodelled scope filter operator: ${operator}`)
    }
  })
}

export const matchesScopeWhere = (value: unknown, where: unknown): boolean => {
  const row = record(value)
  const filter = record(where)
  assert.ok(filter, 'a scope query must be an object')
  if (!row) return false
  return Object.entries(filter).every(([field, condition]) => {
    if (condition === undefined) return true
    if (field === 'AND' || field === 'OR') {
      const clauses = Array.isArray(condition) ? condition : [condition]
      return field === 'AND' ? clauses.every(clause => matchesScopeWhere(row, clause))
        : clauses.some(clause => matchesScopeWhere(row, clause))
    }
    assert.notEqual(field, 'NOT', 'model SQL NULL semantics before adding NOT to the scope fake')
    return Object.hasOwn(row, field) && matchesField(row[field], condition)
  })
}

/** Check the real captured directory predicate, independently of its object layout. */
export const assertDirectoryScope = (where: unknown, scope: {
  organizationId: string; teamId: string; userId: string
}): void => {
  const team = { guestSetups: [{ userId: 'another-person' }] }
  const guestTeam = { guestSetups: [{ userId: scope.userId }] }
  const project = { teamId: scope.teamId, team, teams: [], members: [] }
  const base = { organizationId: scope.organizationId, projectId: 'project', teamId: scope.teamId, team,
    project, type: 'standard', visibility: 'public', members: [],
    systemChannelType: null, deletedAt: null }
  const cases = [
    ['selected public', base, true],
    ['selected private member', { ...base, visibility: 'private', members: [{ userId: scope.userId }] }, true],
    ['selected private nonmember', { ...base, visibility: 'private', members: [{ userId: 'another-person' }] }, false],
    ['sibling project despite ambient team', { ...base, project: { ...project, teamId: 'sibling-team' } }, false],
    ['foreign organization', { ...base, organizationId: 'foreign-organization' }, false],
    ['selected Clients room', { ...base, projectId: null, project: null, systemChannelType: 'client_channel' }, false],
    ['private Clients member', { ...base, projectId: null, project: null, systemChannelType: 'client_channel',
      visibility: 'private', members: [{ userId: scope.userId }] }, false],
    ['project-free ordinary room', { ...base, projectId: null, project: null }, false],
    ['legacy team anchor',
      { ...base, project: { ...project, teamId: null, team: null, teams: [{ id: scope.teamId, ...team }] } }, true],
    ['a guest outside their projects', { ...base, project: { ...project, team: guestTeam } }, false],
    ['a guest in their project',
      { ...base, project: { ...project, team: guestTeam, members: [{ userId: scope.userId }] } }, true],
    ['a guest in their direct message', { ...base, type: 'dm', visibility: 'private',
      members: [{ userId: scope.userId }], project: { ...project, team: guestTeam } }, true],
  ] as const
  for (const [name, row, expected] of cases) assert.equal(matchesScopeWhere(row, where), expected, name)
}
