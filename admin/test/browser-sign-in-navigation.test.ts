import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('a sign-in card opens the person’s own browser, on the session it names', () => {
  const card = readSource('../src/components/features/channels/AgentCardMessage.tsx')
  const panel = readSource('../src/components/features/browser-cloud/AgentScreenPanel.tsx')

  // Their conversation with themselves, as the server finds or makes it — never
  // a key built here — and its Browser tool, with the session preselected.
  assert.match(card, /openDm\.mutate\(me\.user\.id,/)
  assert.match(card, /const login = card\.browserLogin/)
  assert.match(card, /navigate\(`\/channels\/\$\{channel\.id\}\/tools\/browser\?session=\$\{login\.session\}`\)/)
  assert.match(card, /const here = signInDoorwayHere\(login, card\.cardId\)/)
  assert.match(card, /if \(here\) \{\s*void navigate\(here\)\s*return/)
  assert.match(panel, /directSessionOf\(searchParams\.get\('session'\)\)/)
  // The card no longer starts a browser of its own.
  assert.doesNotMatch(card, /PersonalBrowserAccessGrant|handoverSessionId/)
})

test('Done retires the claim intent and never lets an adopted run auto-reclaim control', () => {
  const panel = readSource('../src/components/features/browser-cloud/AgentScreenPanel.tsx')
  const viewer = readSource('../src/components/features/browser-cloud/AgentScreenViewer.tsx')

  assert.match(
    panel,
    /const finishHandover = \(\) => \{\s*setClaimForPerson\(false\)\s*overlay\.requestClose\(\)/,
  )
  assert.match(
    viewer,
    /const shouldClaim = session\.data\?\.canControl === true\s*&& session\.data\?\.runId === null\s*&& claimOnLive/,
  )
  assert.doesNotMatch(viewer, /privateAccess/)
})
