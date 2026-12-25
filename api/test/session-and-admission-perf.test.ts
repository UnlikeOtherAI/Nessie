import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { SignJWT } from 'jose'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseUserId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { teamScopeViewer, visibleUserAlertWhere } from '@nessie/db'
import {
  issueSessionToken,
  verifySessionToken,
  verifySessionTokenForLogout,
} from '../src/auth/session.js'
import {
  attachRequestAdmissionFacts,
  requestAdmissionFactsOf,
  retireRequestAdmissionFacts,
} from '../src/services/request-admission-cache.js'

const SECRET = 'synthetic-session-verifier-test-secret'
const UUID = '00000000-0000-4000-8000-000000000001'

const baseInput = {
  sub: UUID,
  org: UUID,
  proj: UUID,
  team: UUID,
  roles: ['owner'],
  providerId: 'local-bootstrap',
  providerType: 'local-bootstrap' as const,
  tv: 2,
}

const signRawJwt = (header: Record<string, unknown>, payload: Record<string, unknown>, secret = SECRET): string => {
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url')
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const s = createHmac('sha256', Buffer.from(secret, 'utf8')).update(`${h}.${p}`).digest('base64url')
  return `${h}.${p}.${s}`
}

test('fast HMAC session verifier round-trips issued tokens and stays compatible with jose HS256', async () => {
  const issued = await issueSessionToken(baseInput, SECRET, 120)
  const verified = await verifySessionToken(issued.token, SECRET)
  assert.equal(verified.ok, true)
  if (!verified.ok) return
  assert.deepEqual(verified.claims, issued.claims)

  // Verify a token signed by `jose` without explicit `typ` still passes and strips extra keys.
  const now = Math.floor(Date.now() / 1000)
  const joseToken = await new SignJWT({
    ...baseInput,
    sid: randomUUID(),
    extraUnknownClaim: 'must-be-stripped',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(new TextEncoder().encode(SECRET))
  const joseVerified = await verifySessionToken(joseToken, SECRET)
  assert.equal(joseVerified.ok, true)
  if (!joseVerified.ok) return
  assert.equal('extraUnknownClaim' in joseVerified.claims, false)
})

test('fast HMAC session verifier enforces expiration, logout tolerance, signature, header, nbf, and uoaIdentity', async () => {
  const expired = await issueSessionToken(baseInput, SECRET, -5)
  const expiredRes = await verifySessionToken(expired.token, SECRET)
  assert.deepEqual(expiredRes, { ok: false, code: 'TOKEN_EXPIRED', message: 'Session expired' })

  const logoutRes = await verifySessionTokenForLogout(expired.token, SECRET)
  assert.equal(logoutRes.ok, true)

  const tampered = `${expired.token.slice(0, -1)}${expired.token.endsWith('A') ? 'B' : 'A'}`
  assert.equal((await verifySessionTokenForLogout(tampered, SECRET)).ok, false)

  const now = Math.floor(Date.now() / 1000)
  const futureNbf = signRawJwt({ alg: 'HS256', typ: 'JWT' }, {
    ...baseInput, sid: randomUUID(), iat: now, exp: now + 60, nbf: now + 30,
  })
  assert.equal((await verifySessionToken(futureNbf, SECRET)).ok, false)

  const badAlg = signRawJwt({ alg: 'HS384', typ: 'JWT' }, {
    ...baseInput, sid: randomUUID(), iat: now, exp: now + 60,
  })
  assert.equal((await verifySessionToken(badAlg, SECRET)).ok, false)

  const badCrit = signRawJwt({ alg: 'HS256', typ: 'JWT', crit: ['exp'] }, {
    ...baseInput, sid: randomUUID(), iat: now, exp: now + 60,
  })
  assert.equal((await verifySessionToken(badCrit, SECRET)).ok, false)

  const localWithUoaIdentity = signRawJwt({ alg: 'HS256', typ: 'JWT' }, {
    ...baseInput,
    sid: randomUUID(),
    iat: now,
    exp: now + 60,
    uoaIdentity: {
      subject: 'sub-1',
      organizationId: 'org-1',
      teamId: 'team-1',
      tokenVersion: 1,
      assuranceCredentialId: randomUUID(),
    },
  })
  assert.equal((await verifySessionToken(localWithUoaIdentity, SECRET)).ok, false)
})

test('request admission facts bind strictly to actor tenant and retire on response', () => {
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: parseUserId(UUID), roles: ['owner'] },
    tenant: {
      organizationId: parseOrganizationId(UUID),
      projectId: parseProjectId(UUID),
      teamId: parseTeamId(UUID),
    },
    actionContext: { requestId: randomUUID(), sessionId: randomUUID() },
  }
  attachRequestAdmissionFacts(actor, {
    externalOrgId: null,
    isGuest: false,
    localRole: 'owner',
    organizationId: UUID,
    teamId: UUID,
    teamSectionPolicy: { allowAll: true, allowedSections: [] },
    userId: UUID,
  })
  assert.equal(requestAdmissionFactsOf(actor)?.isGuest, false)
  // Mutating tenant breaks the binding so mismatched facts are never reused.
  actor.tenant.teamId = parseTeamId('00000000-0000-4000-8000-000000000002')
  assert.equal(requestAdmissionFactsOf(actor), undefined)
  actor.tenant.teamId = parseTeamId(UUID)
  assert.equal(requestAdmissionFactsOf(actor)?.localRole, 'owner')
  retireRequestAdmissionFacts(actor)
  assert.equal(requestAdmissionFactsOf(actor), undefined)
})

test('teamScopeViewer elides guest subqueries only when live-verified non-guest', () => {
  assert.equal(teamScopeViewer(UUID, false), null)
  assert.equal(teamScopeViewer(UUID, true), UUID)
  assert.equal(teamScopeViewer(UUID, undefined), UUID)

  const nonGuestWhere = JSON.stringify(visibleUserAlertWhere({
    organizationId: UUID,
    teamId: UUID,
    userId: UUID,
    onlyKinds: ['mention', 'task_assigned'],
    viewerIsGuest: false,
  }))
  const unknownGuestWhere = JSON.stringify(visibleUserAlertWhere({
    organizationId: UUID,
    teamId: UUID,
    userId: UUID,
    onlyKinds: ['mention', 'task_assigned'],
  }))
  assert.equal(nonGuestWhere.includes('guestSetups'), false)
  assert.equal(unknownGuestWhere.includes('guestSetups'), true)
})
