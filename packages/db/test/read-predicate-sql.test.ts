import assert from 'node:assert/strict'
import test from 'node:test'
import { agentReadSqlWhere } from '../src/read-predicate-sql.js'

const USER = '10000000-0000-4000-8000-000000000001'
const AGENT = '10000000-0000-4000-8000-000000000002'
const count = (text: string, part: string) => text.split(part).length - 1

test('every holds when no related row fails the filter', () => {
  const sql = agentReadSqlWhere('Channel', 'c', { agentBindings: { every: { agentId: AGENT } } })
  // No binding of this channel may be another agent's: the failing rows are the ones excluded.
  assert.match(sql.text, /^\(+NOT \("c"\."id" IN \(SELECT /)
  assert.match(sql.text, /IS NOT NULL AND NOT \(/)
  assert.deepEqual(sql.values, [AGENT])
})

test('a relation filter applies every operator it names', () => {
  const both = agentReadSqlWhere('Channel', 'c', { members: { some: { userId: USER }, every: { userId: USER } } })
  assert.equal(count(both.text, ' IN (SELECT '), 2, 'one membership read for some and one for every')
  assert.equal(count(both.text, 'NOT ('), 2, 'every negates its filter and its membership')
  assert.deepEqual(both.values, [USER, USER])
  const some = agentReadSqlWhere('Channel', 'c', { members: { some: { userId: USER } } })
  assert.equal(count(some.text, ' IN (SELECT '), 1)
  assert.equal(count(some.text, 'NOT ('), 0)
  // An absent operator is absent, as Prisma reads it.
  const sparse = agentReadSqlWhere('Channel', 'c', { members: { some: { userId: USER }, every: undefined } })
  assert.equal(sparse.text, some.text)
})

test('none and every differ only in which rows they exclude', () => {
  const none = agentReadSqlWhere('Channel', 'c', { agentBindings: { none: { agentId: AGENT } } })
  const every = agentReadSqlWhere('Channel', 'c', { agentBindings: { every: { agentId: AGENT } } })
  assert.equal(every.text.replace('IS NOT NULL AND NOT (', 'IS NOT NULL AND ('), none.text)
  assert.deepEqual(every.values, none.values)
})

test('what the compiler cannot express fails closed', () => {
  const refuse = (where: unknown, reason: RegExp) =>
    assert.throws(() => agentReadSqlWhere('Channel', 'c', where), reason)
  // Operators beside a nested field would silently drop one of the two.
  refuse({ members: { some: { userId: USER }, userId: USER } }, /UNSUPPORTED_READ_RELATION_FILTER/)
  refuse({ members: { every: null } }, /UNSUPPORTED_READ_RELATION_FILTER|INVALID_AGENT_LIST_PREDICATE/)
  refuse({ members: { all: { userId: USER } } }, /UNKNOWN_AGENT_LIST_FIELD:ChannelMember\.all/)
  refuse({ slug: { startsWith: 'a' } }, /UNSUPPORTED_AGENT_LIST_OPERATOR:startsWith/)
  refuse({ nothingLikeThis: 1 }, /UNKNOWN_AGENT_LIST_FIELD:Channel\.nothingLikeThis/)
})
