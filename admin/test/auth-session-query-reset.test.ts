import assert from 'node:assert/strict'
import test from 'node:test'

import type { MeResponse } from '@nessie/schemas'
import { createSessionMutationCoordinator } from '@nessie/client-core'
import { contentSessionId, sessionContentToken } from './helpers/session-content-token'
import {
  createSessionQueryBoundary,
  fetchCurrentSessionSnapshot,
  hasSessionBoundaryChanged,
  isCurrentSessionResponse,
} from '../src/providers/auth-session-query-reset.js'

const me = (
  organizationId: string,
  projectId: string,
  teamId: string,
  userId = 'user-a',
): MeResponse => ({
  context: { bootstrapMode: false, organizationId, projectId, teamId },
  user: { id: userId },
  session: { sessionId: contentSessionId },
} as unknown as MeResponse)

test('changed live entitlements reset cached reads even when the user and tenant are unchanged', async () => {
  const current = { ...me('org', 'project', 'team'), user: { id: 'person', roleIds: ['owner'] } } as MeResponse
  let resets = 0
  const boundary = createSessionQueryBoundary({
    cacheScope: (session) => JSON.stringify(session.user.roleIds),
    readCurrentMe: () => current,
    readCurrentToken: () => sessionContentToken(current),
    resetTenantQueries: async () => { resets += 1 },
  })
  await boundary.beforeApply({ me: current, token: sessionContentToken(current) })
  assert.equal(resets, 0)
  await boundary.beforeApply({ me: { ...current, user: { ...current.user, roleIds: ['member'] } },
    token: sessionContentToken(current) })
  assert.equal(resets, 1)
})

test('session boundary comparison covers user, organization, project, and team', () => {
  const current = me('org-a', 'project-a', 'team-a')

  assert.equal(hasSessionBoundaryChanged(null, current), false)
  assert.equal(hasSessionBoundaryChanged(current, me('org-a', 'project-a', 'team-a')), false)
  assert.equal(hasSessionBoundaryChanged(current, me('org-b', 'project-a', 'team-a')), true)
  assert.equal(hasSessionBoundaryChanged(current, me('org-a', 'project-b', 'team-a')), true)
  assert.equal(hasSessionBoundaryChanged(current, me('org-a', 'project-a', 'team-b')), true)
  assert.equal(hasSessionBoundaryChanged(current, me('org-a', 'project-a', 'team-a', 'user-b')), true)
})

test('late profile responses cannot restore an old session boundary', () => {
  const current = me('org-b', 'project-b', 'team-b', 'user-a')

  assert.equal(
    isCurrentSessionResponse(current, me('org-b', 'project-b', 'team-b', 'user-a')),
    true,
  )
  assert.equal(
    isCurrentSessionResponse(current, me('org-a', 'project-a', 'team-a', 'user-a')),
    false,
  )
  assert.equal(
    isCurrentSessionResponse(current, me('org-b', 'project-b', 'team-b', 'user-b')),
    false,
  )
  assert.equal(
    isCurrentSessionResponse(null, me('org-b', 'project-b', 'team-b', 'user-a')),
    false,
  )
  assert.equal(isCurrentSessionResponse(current, { ...current,
    session: { ...current.session, sessionId: '22222222-2222-4222-8222-000000000010' } }), false)
})

test('same-team SID or scope replacement cancels before apply; ordinary bearer renewal retains content', async () => {
  const current = me('org', 'project', 'team')
  let originalToken = sessionContentToken(current)
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => current, readCurrentToken: () => originalToken,
    resetTenantQueries: async () => { events.push('cancel', 'clear') },
  })
  const coordinator = createSessionMutationCoordinator({
    beforeApply: boundary.beforeApply,
    applySession: (payload) => { originalToken = payload.token; events.push('apply') },
    clearSession: () => assert.fail('valid replacement must stay signed in'),
    refresh: async () => assert.fail('this test uses explicit replacements'),
  })
  await coordinator.run(async () => ({ me: current, token: sessionContentToken(current, { rotation: 2 }) }))
  assert.deepEqual(events, ['apply'])
  events.length = 0
  await coordinator.run(async () => ({ me: current, token: sessionContentToken(current, { generation: '1' }) }))
  assert.deepEqual(events, ['cancel', 'clear', 'apply'])
  events.length = 0
  const replacement = { ...current,
    session: { ...current.session, sessionId: '22222222-2222-4222-8222-000000000010' } }
  await coordinator.run(async () => ({ me: replacement,
    token: sessionContentToken(replacement, { sessionId: replacement.session.sessionId! }) }))
  assert.deepEqual(events, ['cancel', 'clear', 'apply'])
})

test('a bearer and me mismatch refuses before retiring the still-current session', async () => {
  const current = me('org', 'project', 'team')
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => current, readCurrentToken: () => sessionContentToken(current),
    resetTenantQueries: async () => { events.push('retire') },
  })
  const next = { ...current, session: { ...current.session,
    sessionId: '22222222-2222-4222-8222-000000000010' } }
  await assert.rejects(boundary.beforeApply({ me: next, token: sessionContentToken(current) }),
    { name: 'SessionContentBoundaryError' })
  assert.deepEqual(events, [])
})

test('a delayed startup snapshot cannot overwrite a refreshed token session', async () => {
  let currentToken: string | null = 'source-token'
  let releaseSnapshot: ((value: { team: string }) => void) | undefined
  const delayedSnapshot = new Promise<{ team: string }>((resolve) => {
    releaseSnapshot = resolve
  })

  const pendingSnapshot = fetchCurrentSessionSnapshot({
    fetchSession: async (token) => {
      assert.equal(token, 'source-token')
      return delayedSnapshot
    },
    readCurrentToken: () => currentToken,
  })

  currentToken = 'target-token'
  releaseSnapshot?.({ team: 'source' })

  assert.equal(await pendingSnapshot, null)
})

test('startup restoration accepts a snapshot while its bearer remains current', async () => {
  const snapshot = { team: 'source' }

  assert.strictEqual(
    await fetchCurrentSessionSnapshot({
      fetchSession: async (token) => {
        assert.equal(token, 'source-token')
        return snapshot
      },
      readCurrentToken: () => 'source-token',
    }),
    snapshot,
  )
})

test('ordinary refresh clears tenant queries before applying a changed context', async () => {
  let currentMe = me('org-a', 'project-a', 'team-a')
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => currentMe,
    readCurrentToken: () => currentMe ? sessionContentToken(currentMe) : null,
    resetTenantQueries: async () => {
      events.push('cancel')
      events.push('clear')
    },
  })
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => {
      events.push('apply')
      currentMe = payload.me
    },
    beforeApply: boundary.beforeApply,
    clearSession: () => assert.fail('session must remain authenticated'),
    refresh: async () => ({ me: me('org-b', 'project-b', 'team-b'),
      token: sessionContentToken(me('org-b', 'project-b', 'team-b')) }),
  })

  assert.equal(await coordinator.refresh(), sessionContentToken(me('org-b', 'project-b', 'team-b')))
  assert.deepEqual(events, ['cancel', 'clear', 'apply'])
})

test('same-context refresh does not clear and an explicit switch clears once', async () => {
  let currentMe = me('org-a', 'project-a', 'team-a')
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => currentMe,
    readCurrentToken: () => sessionContentToken(currentMe),
    resetTenantQueries: async () => {
      events.push('cancel')
      events.push('clear')
    },
  })
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => {
      events.push(`apply:${payload.me.context.teamId}`)
      currentMe = payload.me
    },
    beforeApply: boundary.beforeApply,
    clearSession: () => assert.fail('session must remain authenticated'),
    refresh: async () => ({ me: me('org-a', 'project-a', 'team-a'),
      token: sessionContentToken(me('org-a', 'project-a', 'team-a'), { rotation: 2 }) }),
  })

  await coordinator.reconcile()
  await coordinator.run(async () => ({
    me: me('org-b', 'project-b', 'team-b'),
    token: sessionContentToken(me('org-b', 'project-b', 'team-b')),
  }))

  assert.deepEqual(events, ['apply:team-a', 'cancel', 'clear', 'apply:team-b'])
})

test('authentication rejection clears cached tenant data', async () => {
  let currentMe: MeResponse | null = me('org-a', 'project-a', 'team-a', 'user-a')
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => currentMe,
    readCurrentToken: () => currentMe ? sessionContentToken(currentMe) : null,
    resetTenantQueries: async () => {
      events.push('cancel')
      events.push('clear')
    },
  })
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => {
      currentMe = payload.me
      events.push(`apply:${payload.me.user.id}`)
    },
    beforeApply: boundary.beforeApply,
    clearSession: async () => {
      await boundary.clear()
      currentMe = null
      events.push('clear-session')
    },
    refresh: async () => null,
  })

  assert.equal(await coordinator.reconcile(), null)

  assert.deepEqual(events, ['cancel', 'clear', 'clear-session'])
})

test('explicit session clearing uses the same cache boundary', async () => {
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => me('org-a', 'project-a', 'team-a'),
    readCurrentToken: () => sessionContentToken(me('org-a', 'project-a', 'team-a')),
    resetTenantQueries: async () => {
      events.push('cancel')
      events.push('clear')
    },
  })

  await boundary.clear()

  assert.deepEqual(events, ['cancel', 'clear'])
})

test('same-tenant different user clears before applying the replacement identity', async () => {
  let currentMe = me('org-a', 'project-a', 'team-a', 'user-a')
  const events: string[] = []
  const boundary = createSessionQueryBoundary({
    readCurrentMe: () => currentMe,
    readCurrentToken: () => sessionContentToken(currentMe),
    resetTenantQueries: async () => {
      events.push('cancel')
      events.push('clear')
    },
  })
  const coordinator = createSessionMutationCoordinator({
    applySession: (payload) => {
      currentMe = payload.me
      events.push(`apply:${payload.me.user.id}`)
    },
    beforeApply: boundary.beforeApply,
    clearSession: () => assert.fail('session must remain authenticated'),
    refresh: async () => assert.fail('refresh is not part of login replacement'),
  })

  await coordinator.run(async () => ({
    me: me('org-a', 'project-a', 'team-a', 'user-b'),
    token: sessionContentToken(me('org-a', 'project-a', 'team-a', 'user-b')),
  }))

  assert.deepEqual(events, ['cancel', 'clear', 'apply:user-b'])
})
