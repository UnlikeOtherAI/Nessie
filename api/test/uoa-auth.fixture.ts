import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'

export const testPrivateKeyPem = String(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
)

export const uoaEnv = {
  UOA_BASE_URL: 'https://1.1.1.1',
  UOA_CLIENT_SECRET: 'client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(testPrivateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://api.example.com/api/auth/sso/config',
  UOA_DOMAIN: 'api.example.com',
  UOA_JWKS_URL: 'https://api.example.com/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://app.example.com/login',
}

export const jwtForClaims = (claims: Record<string, unknown>): string =>
  [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    'signature',
  ].join('.')

export const clientHash = createHash('sha256')
  .update(`${uoaEnv.UOA_DOMAIN}${uoaEnv.UOA_CLIENT_SECRET}`)
  .digest('hex')

export const completeSessionClaims = {
  active: { orgId: 'org-active', teamId: 'team-active' },
  client_id: clientHash,
  domain: uoaEnv.UOA_DOMAIN,
  email: 'ada.lovelace@example.com',
  org: {
    org_id: 'org-active',
    org_role: 'member',
    team_roles: { 'team-active': 'member' },
    teams: ['team-active'],
  },
  sub: 'uoa-user-123',
  tv: 7,
} as const

export const decodeJwtPayload = (token: string): Record<string, unknown> => {
  const payload = token.split('.')[1]
  assert.ok(payload)
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
}

export const withUoaEnv = async <T>(fn: () => Promise<T>): Promise<T> => {
  const previous = Object.fromEntries(
    Object.keys(uoaEnv).map((key) => [key, process.env[key]]),
  )
  Object.assign(process.env, uoaEnv)

  try {
    return await fn()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
}

export const withTokenResponse = async <T>(
  claims: Record<string, unknown>,
  fn: () => Promise<T>,
  expectedUrl = 'https://1.1.1.1/auth/token?config_url=https%3A%2F%2Fapi.example.com%2Fapi%2Fauth%2Fsso%2Fconfig',
  tokenFields: Record<string, unknown> = {},
): Promise<T> => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/org/me') {
      assert.equal(init?.method, undefined)
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${clientHash}`)
      assert.match(new Headers(init?.headers).get('x-uoa-access-token') ?? '', /^Bearer /)
      assert.equal(url.searchParams.get('domain'), uoaEnv.UOA_DOMAIN)
      return new Response(JSON.stringify({
        ok: true,
        org: {
          // `team_directory`, not `teams`. UOA sends the legacy `teams` as an
          // array of id STRINGS from the JWT `org` claim; the objects a picker
          // is built from live here. This fixture used to put the objects
          // under `teams`, which agreed with the parser's own mistake and hid
          // the fact that the directory was empty in production.
          teams: ['team-active', 'team-other'],
          team_directory: [
            {
              avatarImageUrl: '/public/teams/team-active/avatar',
              orgId: 'org-active',
              orgName: 'Active org',
              teamId: 'team-active',
              name: 'Active team',
            },
            {
              avatarImageUrl: 'https://images.example.com/teams/team-other.png',
              orgId: 'org-other',
              orgName: 'Other org',
              teamId: 'team-other',
              name: 'Other team',
            },
            {
              avatarImageUrl: 'data:image/png;base64,unsafe',
              orgId: 'org-other',
              orgName: 'Other org',
              teamId: 'team-unsafe-scheme',
              name: 'Unsafe scheme team',
            },
            {
              avatarImageUrl: '//attacker.example/team.png',
              orgId: 'org-other',
              orgName: 'Other org',
              teamId: 'team-protocol-relative',
              name: 'Protocol-relative team',
            },
            {
              avatarImageUrl: String.raw`/\\attacker.example/team.png`,
              orgId: 'org-other',
              orgName: 'Other org',
              teamId: 'team-backslash-host',
              name: 'Backslash-host team',
            },
          ],
          pending_invites: [
            {
              inviteId: 'invite-valid',
              orgId: 'org-invited',
              teamId: 'team-invited',
              teamName: 'Invited team',
              invitedBy: 'Grace Hopper',
              expiresAt: '2026-09-30T12:00:00.000Z',
            },
            { inviteId: 'invite-missing-org', teamId: 'team-bad', teamName: 'Bad' },
            null,
          ],
        },
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    assert.equal(String(input), expectedUrl)
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${clientHash}`)
    return new Response(
      JSON.stringify({
        access_token: jwtForClaims({ ...completeSessionClaims, ...claims }),
        ...tokenFields,
        expires_in: 1_800,
        refresh_token: 'uoa-refresh-1',
        refresh_token_expires_in: 2_592_000,
        token_type: 'Bearer',
      }),
      {
        status: 200,
        headers: {
          'cache-control': 'no-store',
          'content-type': 'application/json',
        },
      },
    )
  }

  try {
    return await fn()
  } finally {
    globalThis.fetch = previousFetch
  }
}

