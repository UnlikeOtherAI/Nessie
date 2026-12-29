import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Real approval/card/image components with deterministic HTTP bytes. No backend or provider mutation.
const screenshots = resolve(REPO_ROOT, 'tmp', 'publication-ui')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  // Seeded content, rendered by the same browser, makes the screenshot preview visible at both widths.
  const seed = await browser.newPage({ viewport: { width: 640, height: 320 } })
  await seed.setContent(`<main style="font:20px system-ui;background:#f5f7fb;padding:32px;height:256px">
    <p style="font-size:14px;color:#566176">Seeded verification screenshot</p>
    <h1 style="font-size:28px">Login confirmed</h1>
    <p>The test account can reach its project.</p>
    <p style="color:#16734a">✓ Signed in</p></main>`)
  const png = await seed.screenshot({ type: 'png' })
  await seed.close()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(180_000)
    page.setDefaultTimeout(30_000)
    const errors = []
    const leaked = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (/^\/api\/(?:v1\/(?:executors|agents\/runs)|executor-commands|attachments)(?:\/|$)/.test(path)
        || (path.startsWith('/api/') && /unapproved|private-run/.test(path))) leaked.push(request.url())
    })
    for (const [label, resolution] of [['Yes', 'approved'], ['No', 'rejected']]) {
      await page.goto(`${ADMIN_URL}/e2e/ticket-publication/index.html?decision=setup`)
      await page.getByText('May an operator install Demo SDK 3.1 on Studio?').waitFor()
      await page.getByText('This lets the operator perform this setup once.').waitFor()
      await page.getByRole('button', { name: label, exact: true }).click()
      await page.waitForFunction(() => window.__ticketPublication.posts.length === 1)
      assert.equal(await page.evaluate(() => window.__ticketPublication.posts[0].resolution), resolution)
    }
    let release
    const waiting = new Promise(resolve => { release = resolve })
    const screenshotRoute = '**/api/v1/workflows/approvals/*/ticket-comment/files/*'
    let reads = 0
    await page.route(screenshotRoute, async route => {
      reads += 1
      if (reads === 1) return route.fulfill({ status: 503 })
      if (reads === 2) return route.fulfill({ status: 200, contentType: 'image/png', body: 'broken image' })
      await waiting
      await route.fulfill({ status: 200, contentType: 'image/png', body: png })
    })
    await page.goto(`${ADMIN_URL}/e2e/ticket-publication/index.html`, { waitUntil: 'domcontentloaded' })
    await page.getByTestId('ticket-publication-preview').waitFor({ timeout: 180_000 })
    const approve = page.getByTestId('approval-gate-approve')
    assert.equal(await approve.textContent(), 'Approve')
    assert.equal(await page.getByTestId('approval-gate-cancel').textContent(), 'Cancel')
    const preview = page.getByTestId('ticket-publication-preview')
    for (const failure of ['unavailable screenshot', 'undecodable screenshot']) {
      await preview.getByText('Screenshot unavailable. The comment cannot be approved.', { exact: false }).waitFor()
      assert.equal(await approve.isDisabled(), true, failure)
      assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
      await Promise.all([
        page.waitForRequest(screenshotRoute),
        preview.getByRole('button', { name: 'Retry', exact: true }).click(),
      ])
    }
    await preview.getByRole('status').waitFor()
    assert.equal(await approve.isDisabled(), true, 'approval waits until exact screenshot bytes render')
    release()
    await page.waitForFunction(() => document.querySelector('[data-testid="approval-gate-approve"]')?.disabled === false)
    assert.match(await page.getByTestId('ticket-publication-body').innerText(), /The login error is fixed/)
    assert.match(await page.getByTestId('ticket-publication-preview').innerText(), /KM-1/)
    assert.equal(await page.locator('[data-testid="ticket-publication-preview"] img').count(), 1)
    assert.equal(await page.locator('[data-testid="ticket-publication-preview"] img')
      .evaluate(image => image.naturalWidth), 640)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: resolve(screenshots, `approved-draft-${width}.png`) })
    assert.equal((await page.evaluate(() => window.__ticketPublication.posts)).length, 0)
    await page.evaluate(() => window.__ticketPublication.setMode('closed'))
    await page.getByTestId('ticket-publication-preview').waitFor({ state: 'detached' })
    assert.equal(await approve.isDisabled(), true)
    assert.equal(await page.getByText('The login error is fixed.', { exact: false }).count(), 0)
    await page.screenshot({ path: resolve(screenshots, `closed-draft-${width}.png`) })
    await page.evaluate(() => window.__ticketPublication.setMode('unknown'))
    await page.getByText('Could not confirm whether the comment was posted. Check Linear before retrying.').waitFor()
    assert.equal(await page.getByText('Needs your approval', { exact: false }).count(), 0)
    assert.equal(await page.getByText('Action approved', { exact: false }).count(), 1)
    assert.equal(await page.getByTestId('ticket-publication-preview').count(), 0)
    assert.equal(await page.getByTestId('approval-gate-approve').count(), 0)
    assert.deepEqual(leaked, [])
    assert.deepEqual(errors, [])
    await page.screenshot({ path: resolve(screenshots, `unconfirmed-${width}.png`) })
    await page.evaluate(() => window.__ticketPublication.setMode('posted'))
    await page.getByText('The comment was posted to Linear.', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('ticket-publication-preview').count(), 0)
    assert.equal(await page.getByTestId('approval-gate-approve').count(), 0)
    await page.screenshot({ path: resolve(screenshots, `posted-${width}.png`) })
    await page.evaluate(() => window.__ticketPublication.setMode('not-copied'))
    await page.getByText('The comment was posted to Linear. It was not added to this ticket in Nessie. Check Linear to view it.').waitFor()
    assert.equal(await page.getByTestId('ticket-publication-preview').count(), 0)
    assert.equal(await page.getByTestId('approval-gate-approve').count(), 0)
    assert.equal((await page.evaluate(() => window.__ticketPublication.posts)).length, 0)
    assert.deepEqual(leaked, [])
    assert.deepEqual(errors, [])
    await page.screenshot({ path: resolve(screenshots, `not-copied-${width}.png`) })
    await page.evaluate(() => window.__ticketPublication.setMode('pending'))
    await page.waitForFunction(() => document.querySelector('[data-testid="approval-gate-approve"]')?.disabled === false)
    assert.equal(reads, 4, 'reopening the draft requests fresh screenshot bytes')
    // The card is the question: one press answers it, with no second dialog.
    await page.getByTestId('approval-gate-approve').click()
    await page.waitForFunction(() => window.__ticketPublication.posts.length === 1)
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [{ resolution: 'approved' }])
    await page.goto(`${ADMIN_URL}/e2e/ticket-publication/index.html?mode=unknown&draft=readable`)
    const uncertain = page.getByText('Could not confirm whether the comment was posted. Check Linear before retrying.')
    for (const [mode, message] of [
      ['unknown', 'Could not confirm whether the comment was posted. Check Linear before retrying.'],
      ['posted', 'The comment was posted to Linear.'],
      ['not-copied', 'The comment was posted to Linear. It was not added to this ticket in Nessie. Check Linear to view it.'],
    ]) {
      if (mode !== 'unknown') await page.evaluate(value => window.__ticketPublication.setMode(value), mode)
      await page.getByText(message, { exact: true }).waitFor()
      await preview.getByText('The login error is fixed.', { exact: true }).waitFor()
      assert.equal(await uncertain.count(), mode === 'unknown' ? 1 : 0)
      assert.equal(await approve.count(), 0)
      assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(leaked, [])
    for (const [decision, result] of [
      ['changed', 'The document changed or moved. This approval published nothing. Any earlier published version was kept.'],
      ['denied', 'Publishing access changed. This approval published nothing. Any earlier published version was kept.'],
      ['review_required', 'Check the document and request a fresh review.'],
      ['published', 'The reviewed version was published.'],
      ['ordinary', 'Action approved'],
    ]) {
      const fixture = new URL(page.url())
      fixture.search = new URLSearchParams({ decision, holdRead: '1' }).toString()
      await page.goto(fixture.href)
      const card = page.getByTestId('approval-gate')
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
      // GET is deliberately held. The resolve response itself must settle the card.
      await card.getByText(result, { exact: true }).waitFor()
      assert.equal(await card.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
      assert.equal(await card.getByText('Needs your approval', { exact: true }).count(), 0)
      if (decision === 'review_required') await card.getByText('Expired', { exact: true }).waitFor()
      assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [{ resolution: 'approved' }])
      await page.evaluate(() => window.__ticketPublication.releaseRead())
    }
    const history = new URL(page.url())
    history.search = '?decision=unknown'
    await page.goto(history.href)
    const historicalCard = page.getByTestId('approval-gate')
    await historicalCard.getByText('The record does not show whether this version was published.', { exact: true }).waitFor()
    assert.equal(await historicalCard.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
    assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
    const draftUrl = draft => `${ADMIN_URL}/e2e/ticket-publication/index.html?draft=${draft}`
    const unavailable = page.getByText('This draft is unavailable or its work access ended. Prepare a new draft.')
    const beforeReads = reads
    for (const invalid of ['mismatch', 'wrong-file']) {
      await page.goto(draftUrl(invalid))
      await unavailable.waitFor()
      assert.equal(await approve.isDisabled(), true)
      assert.equal(await preview.count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
      assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
    }
    assert.equal(reads, beforeReads, 'a different approval cannot supply screenshot bytes')
    await page.goto(draftUrl('retry'))
    const retry = page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    assert.equal(await approve.isDisabled(), true)
    await retry.click()
    await preview.getByText('The login error is fixed.', { exact: true }).waitFor()
    const paths = await page.evaluate(() => window.__ticketPublication.draftReads)
    assert.equal(paths.length, 2)
    assert.equal(paths[0], paths[1])
    assert.equal(await approve.isEnabled(), true)
    await page.evaluate(() => window.__ticketPublication.setMode('rejected'))
    await preview.waitFor({ state: 'detached' })
    assert.equal(await approve.count(), 0)
    assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
    await page.evaluate(() => window.__ticketPublication.releaseRead())

    await page.clock.install()
    await page.goto(draftUrl('expires'))
    await preview.getByText('The login error is fixed.', { exact: true }).waitFor()
    assert.equal(await approve.isEnabled(), true)
    await page.clock.fastForward(61_000)
    await unavailable.waitFor()
    assert.equal(await approve.isDisabled(), true)
    assert.equal(await preview.count(), 0)
    assert.equal(await page.getByTestId('approval-gate-cancel').isEnabled(), true)
    assert.deepEqual(await page.evaluate(() => window.__ticketPublication.posts), [])
    assert.deepEqual(errors, [])
    assert.deepEqual(leaked, [])
    await context.close()
    console.log(`${width}: exact preview, loaded screenshot gate, closed draft, private verification status passed`)
  }
} finally { await browser.close(); await stopProcess(admin) }
