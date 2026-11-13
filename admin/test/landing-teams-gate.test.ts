import assert from 'node:assert/strict'
import test from 'node:test'

import { canReadLandingTeams } from '../src/facades/auth/landing-teams-gate'

/**
 * The sign-in page's team list is the homepage's read, which answers one
 * origin and lists every refresh family the browser holds. Both halves of the
 * rule are a request that must not be made: one can only be refused, the other
 * would offer back a sign-in somebody ended on this device.
 */

test('only the page the website serves asks for the team list', () => {
  assert.equal(canReadLandingTeams({ pageOrigin: 'https://nessie.works', signedOutHere: false }), true)
  for (const pageOrigin of [
    'https://app.nessie.works',
    'https://www.nessie.works',
    'https://acme.nessie.works',
    'https://nessie.works.evil.example',
    'http://nessie.works',
    'http://localhost:5455',
    'tauri://localhost',
  ]) {
    assert.equal(canReadLandingTeams({ pageOrigin, signedOutHere: false }), false, pageOrigin)
  }
})

test('a device that remembers a sign-out never asks, on the website origin either', () => {
  assert.equal(canReadLandingTeams({ pageOrigin: 'https://nessie.works', signedOutHere: true }), false)
})
