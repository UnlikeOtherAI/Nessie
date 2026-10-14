import type { SelfProfileReader } from '../../src/services/current-self-profile.js'

/** Canonical transport result, independent of any stale local user row. */
export const readCanonicalSelfFixture: SelfProfileReader = async (identity) => ({
  id: identity.subject, email: 'current@example.test', name: 'Current Name',
  pronouns_preset: null, pronouns_custom: null, pronouns_display: null,
  avatar_url: 'https://uoa.example.test/profile/me/avatar',
  avatar_image_url: 'https://uoa.example.test/profile/me/avatar',
  twofa_enabled: false, created_at: '2026-01-01T00:00:00Z',
})
