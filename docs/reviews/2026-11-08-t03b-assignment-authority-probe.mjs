import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

// Read immutable Git objects only. This runs extracted, unchanged JavaScript
// bodies/expressions with synthetic inputs, never an application or DB path.
const revision = 'e97125e9498e5f6414a48e2b83cbd60e1a36a0fd'
const publicRevision = '2bc2a8411c68908586c6df5d3352fb82506a6d60'
const corrected = '04f312a180e83165bdb579e990bdd25a7db3b745'
const source = (path, commit = revision, directory = '.') => execFileSync(
  'git', ['--no-replace-objects', '-C', directory, 'show', `${commit}:${path}`],
  { encoding: 'utf8', maxBuffer: 1024 * 1024 },
).replaceAll('\r\n', '\n')
const functionBody = (text, name) => {
  const start = text.indexOf(`export const ${name} = `)
  assert.ok(start >= 0)
  const arrow = text.indexOf('=> {', start)
  const end = text.indexOf('\n}', arrow)
  assert.ok(arrow > start && end > arrow)
  return text.slice(arrow + 4, end)
}

const ownership = source('packages/executor-manage/src/executor-coding-session-owner.ts')
const expression = ownership.match(/export const executorCodingSessionsAllowed = [^\n]+=>\n([^\n]+)/)?.[1]
assert.ok(expression)
const ownerAllowed = new Function('executor', 'actorUserId', `return (${expression})`)
const scopeFacts = new Function('executor', 'actorUserId', 'agentId', 'context', functionBody(
  source('packages/executor-manage/src/executor-scope-facts.ts'), 'resolveExecutorScopeFacts',
))
const humanWhere = new Function('userId', 'actor', functionBody(
  source('packages/executor-manage/src/executor-private-assignment-authority.ts'), 'executorHumanAssignmentWhere',
))

const userId = '11111111-1111-4111-8111-111111111111'
const agentId = '22222222-2222-4222-8222-222222222222'
const actor = { actionContext: { uoaIdentity: { subject: 'subject:B' } } }
const machine = { scopeKind: 'private', pairingOwnerUserId: userId, projectId: null,
  pairingUoaIdentity: { subject: 'subject:A' }, privateAssignments: [
    { principalKind: 'agent', agentId, userId: null, role: 'use' },
  ] }
const sharedScope = scopeFacts(machine, userId, agentId, { projectId: null, projectMember: false, sharedUse: true })
assert.deepEqual(sharedScope, { agentAssigned: true, humanAssignment: 'use', kind: 'private' })
assert.equal(ownerAllowed(machine, userId), true)
const currentGrant = humanWhere(userId, actor)
assert.deepEqual(currentGrant, { principalKind: 'user', userId, invalidatedAt: null,
  userUoaSubject: 'subject:B', user: { uoaSub: 'subject:B' } })

// Execute the actual final filter construction, without claiming to execute
// Prisma matching, human admission, SQL, or the service that supplies its inputs.
const grantBody = functionBody(source('packages/executor-manage/src/executor-session-access.ts'), 'sessionGrantWhere')
const finalReturn = grantBody.slice(grantBody.lastIndexOf('  return {\n    executor:'))
assert.ok(finalReturn.startsWith('  return {\n    executor:'))
const sessionWhere = new Function('team', 'viewer', 'userId', 'shared', 'humanAssignment',
  'EXISTING_CODING_SESSION_OWNER_KEY', finalReturn)(
  {}, { organizationId: 'org', teamId: 'team' }, userId, { sessionId: { in: [] } }, currentGrant, 'external',
)
assert.deepEqual(sessionWhere.OR[0], { executor: { pairingOwnerUserId: userId,
  privateAssignments: { some: { ...currentGrant, role: 'admin' } } } })
assert.equal(JSON.stringify(sessionWhere).includes('pairingUoaIdentity'), false)

const protocol = source('packages/protocol/src/executor-coding-sessions.ts', publicRevision, 'executor')
const keyStart = protocol.indexOf('): string => [', protocol.indexOf('export const executorCodingSessionOwnerKeyInput'))
const keyEnd = protocol.indexOf("].join('|')", keyStart) + "].join('|')".length
assert.ok(keyStart >= 0 && keyEnd > keyStart)
const keyInput = new Function('executorId', 'owner', `return ${protocol.slice(keyStart + 13, keyEnd)}`)
const ownerA = { actorUserId: userId, agentId, subject: 'subject:A' }
const ownerB = { actorUserId: userId, agentId, subject: 'subject:B' }
const digest = owner => createHash('sha256').update(keyInput('executor', owner)).digest('hex')
assert.equal(digest(ownerA), digest(ownerB))

const fixedRoster = source('packages/team-admin/src/executor-assignment-roster.ts', corrected)
assert.ok(fixedRoster.includes("import { listTeamMembers } from './uoa-org-roster-pages.js'"))
console.log(JSON.stringify({ revision, publicRevision, corrected,
  sharedScope, uuidOnlyOwnerAllowedForReplacementSubject: true,
  sessionOwnerFilterUsesCurrentGrantWithoutPairingIdentity: true,
  namespaceUnchangedAcrossSubjects: true,
  evidence: 'Extracted pure source expressions only; no application, UOA, provider or PostgreSQL execution.',
  maxRssKiB: process.resourceUsage().maxRSS,
}, null, 2))
