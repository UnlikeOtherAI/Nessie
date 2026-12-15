import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PERSONAL_CHALLENGE_ACCEPTED_AHEAD_MS, PERSONAL_CHALLENGE_LIFETIME_MS,
  PERSONAL_CONTEXT_ACCEPTED_AHEAD_MS, PERSONAL_CONTEXT_LIFETIME_MS,
} from '../src/services/executor-personal-lifetimes.js'

/** Nessie Computer's own check (`executor/src/chatgpt-profile-authority.ts`), on its own clock. */
const computerAccepts = (expiresAt: number, computerNow: number, acceptedAhead: number): boolean =>
  expiresAt > computerNow && expiresAt <= computerNow + acceptedAhead
const challengeAccepted = (expiresAt: number, computerNow: number): boolean =>
  computerAccepts(expiresAt, computerNow, PERSONAL_CHALLENGE_ACCEPTED_AHEAD_MS)
const contextAccepted = (expiresAt: number, computerNow: number): boolean =>
  computerAccepts(expiresAt, computerNow, PERSONAL_CONTEXT_ACCEPTED_AHEAD_MS)

const issuedAt = Date.parse('2026-11-09T21:45:00.000Z')
const ROUND_TRIP_MS = 30

test('a computer whose clock is behind the server accepts its ChatGPT plan challenge', () => {
  const expiresAt = issuedAt + PERSONAL_CHALLENGE_LIFETIME_MS
  // The Mac that could not add a plan: 56 ms behind, answered in about 30 ms.
  for (const behind of [56, 1_000, 15_000]) {
    assert.equal(challengeAccepted(expiresAt, issuedAt + ROUND_TRIP_MS - behind), true, `${behind} ms behind`)
  }
  // Issued at the computer's bound itself, that Mac refused every challenge.
  assert.equal(challengeAccepted(issuedAt + PERSONAL_CHALLENGE_ACCEPTED_AHEAD_MS, issuedAt + ROUND_TRIP_MS - 56), false)
})

test('a computer whose clock is ahead still has time to prove its challenge', () => {
  const expiresAt = issuedAt + PERSONAL_CHALLENGE_LIFETIME_MS
  assert.equal(challengeAccepted(expiresAt, issuedAt + ROUND_TRIP_MS + 15_000), true)
  assert.ok(PERSONAL_CHALLENGE_LIFETIME_MS >= 30_000)
})

test('a delegated context is accepted by a computer up to a minute behind', () => {
  const expiresAt = issuedAt + PERSONAL_CONTEXT_LIFETIME_MS
  for (const behind of [56, 5_000, 59_000]) {
    assert.equal(contextAccepted(expiresAt, issuedAt + ROUND_TRIP_MS - behind), true, `${behind} ms behind`)
  }
  assert.equal(contextAccepted(issuedAt + PERSONAL_CONTEXT_ACCEPTED_AHEAD_MS, issuedAt + ROUND_TRIP_MS - 56), false)
})
