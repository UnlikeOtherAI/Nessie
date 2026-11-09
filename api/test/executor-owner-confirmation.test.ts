import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { executorOwnerConfirmationNeeded } from '../src/services/executor-owner-confirmation.js'

// Projection tests only. Actual custody admission, renewal and audit run through
// real migrated HTTP in executor-original-custody-routes-postgres.test.ts.
const projection = (input: { bound?: boolean; original?: boolean; invalidated?: boolean; live?: boolean }) => ({
  organization: { findUnique: async () => ({ externalOrgId: input.bound === false ? null : 'original-org' }) },
  executorPrivateSessionOwner: { findUnique: async () => input.original
    ? { invalidatedAt: input.invalidated ? new Date(0) : null } : null },
  uoaAssuranceCredential: { findUnique: async () => ({ revokedAt: null,
    expiresAt: input.live ? new Date(Date.now() + 60_000) : new Date(0) }) },
}) as unknown as PrismaClient
const original = { id: randomUUID(), organizationId: randomUUID(), pairingUoaIdentity: {
  subject: 'original-human', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 1,
  assuranceCredentialId: randomUUID(),
} }

test('a live proof alone cannot hide missing or invalidated original ownership', async () => {
  assert.equal(await executorOwnerConfirmationNeeded(projection({ live: true }), original), true)
  assert.equal(await executorOwnerConfirmationNeeded(
    projection({ original: true, invalidated: true, live: true }), original,
  ), true)
  assert.equal(await executorOwnerConfirmationNeeded(projection({ original: true, live: true }), original), false)
})

test('spent/missing custody requires explicit continuity; local unbound computers need no UOA confirmation', async () => {
  assert.equal(await executorOwnerConfirmationNeeded(projection({ original: true }), original), true)
  assert.equal(await executorOwnerConfirmationNeeded(
    projection({ original: true }), { ...original, pairingUoaIdentity: null },
  ), true)
  assert.equal(await executorOwnerConfirmationNeeded(projection({ bound: false }), original), false)
})

test('a newer live UOA token epoch exposes owner confirmation before captured custody expires', async () => {
  const db = projection({ original: true, live: true })
  const identity = { ...original.pairingUoaIdentity, tokenVersion: 4 }
  assert.equal(await executorOwnerConfirmationNeeded(db, original, identity), true)
  assert.equal(await executorOwnerConfirmationNeeded(db, original, {
    ...identity, teamId: 'another-team',
  }), false)
  assert.equal(await executorOwnerConfirmationNeeded(db, original, {
    ...identity, subject: 'another-person',
  }), false)
  assert.equal(original.pairingUoaIdentity.tokenVersion, 1, 'reading recovery never replaces the captured proof')
})
