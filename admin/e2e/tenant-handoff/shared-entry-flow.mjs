import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const APP = 'https://nessie.test'
const TENANT = 'https://acme.nessie.test'
const PROVIDER = 'https://identity.nessie.test'
const RETURN = `${TENANT}/design/channels`

/** The production provider tree, reached through the actual login and recovery buttons. */
export const runSharedEntryFlow = async ({ page, scenario, width, shots, before, sharedStalled,
  counts, documents, releaseExchange, releaseRestoration, restorationAnswered, sharedEntryReads,
  sharedEntryShell, blockedDeparture, expireProof }) => {
  await page.goto(`${APP}/login`)
  if (sharedStalled) {
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
    assert.equal(restorationAnswered(), false, 'explicit sign-in escapes the unanswered restore')
    if (scenario === 'shared-stale-response') {
      const oldAnswer = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/me')
      releaseRestoration()
      await oldAnswer
      await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
    }
  }
  await page.getByRole('button', { name: 'Get in', exact: true }).click()
  await page.waitForURL(url => url.origin === PROVIDER)
  const exchanging = page.waitForRequest(request => new URL(request.url()).pathname === '/api/auth/session')
  await page.getByRole('link', { name: 'Continue', exact: true }).click()
  await exchanging
  assert.equal(new URL(page.url()).pathname, '/login', 'the callback completes in place')
  await page.locator('.entry-stage p.team-opening__message', { hasText: 'Opening your team…' }).waitFor()
  const callbackDocument = documents.length
  if (scenario === 'departure-retry') await page.clock.install()
  const cancelledNavigation = scenario === 'departure-retry' ? page.waitForEvent('requestfailed', {
    predicate: request => request.isNavigationRequest() && new URL(request.url()).origin === TENANT,
  }) : null
  releaseExchange()
  if (scenario === 'departure-retry') {
    await cancelledNavigation
    assert.equal(blockedDeparture(), true)
    assert.equal(counts.mint, 0)
    expireProof()
    await page.clock.fastForward(61_000)
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
  }
  await page.waitForURL(url => url.origin === TENANT && url.hash === '')
  if (scenario === 'incoming-retry') {
    await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
    assert.equal(counts.redeem, 1)
    assert.equal(await page.locator('.admin-shell').count(), 0)
    const sameDocument = documents.length
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await page.locator('.admin-shell').waitFor()
    assert.equal(documents.length, sameDocument, 'retry preserves the document and its cleaned incoming proof')
    assert.equal(counts.redeem, 2, 'the same selected entry is redeemed again')
  }
  await page.locator('.admin-shell').waitFor()
  if (!before) await page.locator('.entry-stage').waitFor({ state: 'detached' })
  assert.deepEqual(documents.slice(callbackDocument), scenario === 'departure-retry' ? [RETURN, RETURN] : [RETURN])
  if (scenario === 'shared-stalled') assert.equal(restorationAnswered(), false)
  if (before) assert.deepEqual([counts.address, counts.mint], [1, 1])
  else {
    assert.deepEqual(counts, { authorize: 1, exchange: 1, switch: 0,
      redeem: scenario === 'incoming-retry' ? 2 : 1, teamRead: 0, address: 0,
      mint: scenario === 'departure-retry' ? 1 : 0 })
    assert.equal(sharedEntryShell(), false, 'no app content on the shared entry')
  }
  console.log(JSON.stringify({ scenario, width, counts, sharedEntryReads, sharedEntryShell: sharedEntryShell() }))
  await page.screenshot({ path: resolve(shots, `${scenario}-destination-${width}.png`), fullPage: true })
}
