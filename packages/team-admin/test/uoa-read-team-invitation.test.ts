import assert from 'node:assert/strict'
import test from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

import { readTeamInvitation } from '../src/uoa-org-roster-invitations.js'
import { UoaRosterUnavailableError } from '../src/uoa-org-request.js'
import { parseUoaInvitations } from '../src/uoa-roster-response.js'

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from('unused').toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

const team = { externalOrgId: 'org_acme', externalTeamId: 'team_family' }

const deps = (respond: (url: string) => Response) => ({
  fetchImpl: (async (url: URL) => respond(url.toString())) as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('parseUoaInvitations reads alternative accepted subject fields and infers accepted status', () => {
  const parsed = parseUoaInvitations({
    data: [
      { id: 'inv_1', status: 'ACCEPTED', accepted_user_id: 'usr_1' },
      { inviteId: 'inv_2', status: 'accepted', acceptedSub: 'usr_2' },
      { invitationId: 'inv_3', status: 'accepted', acceptedUoaSub: 'usr_3' },
      { invite_id: 'inv_4', status: 'accepted', acceptedBy: { subject: 'usr_4' } },
      { id: 'inv_5', acceptedAt: '2026-12-20T12:00:00.000Z', acceptedUserId: 'usr_5' },
      { id: 'inv_6', status: 'accepted', userId: 'usr_6' },
      { id: 'inv_7', status: 'pending', userId: 'usr_inviter_not_acceptor' },
    ],
  })
  assert.deepEqual(
    parsed.map(({ inviteId, status, acceptedUoaSub }) => ({ inviteId, status, acceptedUoaSub })),
    [
      { inviteId: 'inv_1', status: 'accepted', acceptedUoaSub: 'usr_1' },
      { inviteId: 'inv_2', status: 'accepted', acceptedUoaSub: 'usr_2' },
      { inviteId: 'inv_3', status: 'accepted', acceptedUoaSub: 'usr_3' },
      { inviteId: 'inv_4', status: 'accepted', acceptedUoaSub: 'usr_4' },
      { inviteId: 'inv_5', status: 'accepted', acceptedUoaSub: 'usr_5' },
      { inviteId: 'inv_6', status: 'accepted', acceptedUoaSub: 'usr_6' },
      { inviteId: 'inv_7', status: 'pending', acceptedUoaSub: undefined },
    ],
  )
})

test('readTeamInvitation unwraps bare, { data }, { invitation }, and { data: [...] } payloads', async () => {
  await withUoaEnv(async () => {
    const payloads = [
      { id: 'inv_a', status: 'accepted', acceptedUserId: 'usr_child' },
      { data: { id: 'inv_a', status: 'accepted', acceptedUserId: 'usr_child' } },
      { invitation: { id: 'inv_a', status: 'accepted', accepted_user_id: 'usr_child' } },
      { data: { invitation: { inviteId: 'inv_a', status: 'accepted', acceptedSub: 'usr_child' } } },
      { data: [{ id: 'inv_a', status: 'accepted', acceptedUserId: 'usr_child' }] },
    ]
    for (const payload of payloads) {
      const result = await readTeamInvitation(team, 'inv_a', deps(() => json(payload)))
      assert.equal(result?.inviteId, 'inv_a')
      assert.equal(result?.status, 'accepted')
      assert.equal(result?.acceptedUoaSub, 'usr_child')
    }
  })
})

test('readTeamInvitation fails closed on unparseable or mismatched 200 payloads', async () => {
  await withUoaEnv(async () => {
    for (const payload of [
      {},
      { ok: true },
      { data: {} },
      { id: 'inv_other', status: 'accepted', acceptedUserId: 'usr_child' },
      null,
    ]) {
      await assert.rejects(
        readTeamInvitation(team, 'inv_a', deps(() => json(payload))),
        UoaRosterUnavailableError,
      )
    }
  })
})

test('readTeamInvitation falls back to unpaged team invitation history on 404 and fails closed on unusable history', async () => {
  await withUoaEnv(async () => {
    const urls: string[] = []
    const found = await readTeamInvitation(team, 'inv_hist', deps((url) => {
      urls.push(url)
      if (url.includes('/invitations/inv_hist')) return json({ code: 'NOT_FOUND' }, 404)
      return json({
        data: [
          { id: 'inv_hist', acceptedAt: '2026-12-20T12:00:00.000Z', acceptedUserId: 'usr_child' },
        ],
      })
    }))
    assert.equal(urls.length, 2)
    assert.equal(found?.inviteId, 'inv_hist')
    assert.equal(found?.status, 'accepted')
    assert.equal(found?.acceptedUoaSub, 'usr_child')

    const absent = await readTeamInvitation(team, 'inv_gone', deps((url) =>
      url.includes('/invitations/inv_gone')
        ? json({ code: 'NOT_FOUND' }, 404)
        : json({ data: [] })))
    assert.equal(absent, null)

    await assert.rejects(
      readTeamInvitation(team, 'inv_paged', deps((url) =>
        url.includes('/invitations/inv_paged')
          ? json({ code: 'NOT_FOUND' }, 404)
          : json({ data: [], meta: { hasMore: true } }))),
      UoaRosterUnavailableError,
    )
  })
})
