import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

async function signIn(frame) {
  await frame.getByLabel('API token').fill('demo')
  await frame.getByRole('button', { name: 'Sign in' }).click()
  await frame.getByRole('heading', { name: 'Overview', exact: true }).waitFor()
}

async function section(frame, name) {
  const menu = frame.getByLabel('Open the menu')
  if (await menu.isVisible()) await menu.click()
  await frame.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name }).click()
}

export async function checkBuilderella(browser) {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } })
    try {
      const entry = ADMIN_URL + '/e2e/dev/index.html?page=builderella'
      await page.goto(entry + '&fleets=none')
      const intro = page.getByTestId('builderella-intro')
      await intro.waitFor()
      assert.equal(await page.locator('iframe').count(), 0)
      assert.equal(await intro.getByTestId('builderella-repo').getAttribute('href'),
        'https://github.com/UnlikeOtherAI/builderella')
      assert.equal(await intro.getByTestId('builderella-guide').getAttribute('href'),
        'https://nessie.works/docs/dev#builderella')
      assert.ok(await intro.locator('img').evaluate(img => img.complete && img.naturalWidth > 0))
      assert.ok(await intro.evaluate(el => el.scrollWidth <= el.clientWidth))
      await intro.getByRole('button', { name: 'Machines' }).click()
      await page.getByRole('main').getByTestId('dev-machines').waitFor()

      await page.goto(entry + '&fleets=arriving')
      await intro.waitFor()
      await page.frameLocator('iframe[title="Builderella"]').getByLabel('API token').waitFor()
      assert.equal(await intro.count(), 0)

      await page.goto(ADMIN_URL + '/e2e/dev/index.html')
      await page.getByTestId('dev-builderella').click()
      const frame = page.frameLocator('iframe[title="Builderella"]')
      await signIn(frame)
      await frame.getByRole('link', { name: /Cache coverage/ }).waitFor()
      await frame.getByText('1 uncached').waitFor()

      await section(frame, /^Jobs/)
      await frame.getByText('No cache').first().waitFor()
      await frame.getByRole('tab', { name: /^Needs optimization/ }).click()
      await frame.getByText('Warm cache').first().waitFor()
      await frame.getByRole('tab', { name: /^Finished/ }).click()
      await frame.locator('.jobs-table tbody a.job-link').first().click()
      await frame.getByText('Optimization opportunities').waitFor()
      await frame.getByText('warm: cargo-target').waitFor()
      await frame.getByText('Over-reserved').first().waitFor()

      await section(frame, /^Queue/)
      await frame.getByText('Queue optimization and pruning suggestions').waitFor()
      await frame.getByText('3 queued builds for atlas / ci').waitFor()

      await section(frame, /^Machines/)
      const machine = frame.locator('.machines-wrap').getByRole('link', { name: 'builder-1', exact: true })
      await machine.waitFor()
      const cpu = frame.locator('td[data-label="CPU"]')
      assert.match(await cpu.nth(0).innerText(), /Live avg 77%\s*Adaptive cap 80%/)
      assert.match(await cpu.nth(1).innerText(), /Live avg 12%/)
      assert.doesNotMatch(await cpu.nth(1).innerText(), /Adaptive cap/)
      assert.doesNotMatch(await cpu.nth(2).innerText(), /Live avg|Adaptive cap/)
      assert.ok(await frame.locator('.machines-wrap').evaluate(el => el.scrollWidth <= el.clientWidth))
      await machine.click()
      const warning = frame.getByText(/Adaptive load cap at 80%/)
      await warning.waitFor()
      assert.match(await warning.innerText(), /77%, 1 clean run toward the next recovery step/)
      assert.match(await warning.innerText(), /memory pressure while running work/)
      await section(frame, 'Compatibility')
      await frame.getByText('Jobs × machines', { exact: true }).waitFor()
      await frame.getByRole('link', { name: 'builder-2', exact: true }).last().click()
      await frame.getByRole('heading', { name: 'Load', exact: true }).waitFor()
      assert.equal(await frame.getByText(/Adaptive load cap/).count(), 0)

      // The second fleet has machines with the same IDs but an older controller.
      await page.getByText(/Prague ·/).click()
      await signIn(frame)
      await section(frame, /^Machines/)
      await machine.waitFor()
      assert.doesNotMatch(await cpu.nth(0).innerText(), /Live avg|Adaptive cap/)
      await machine.click()
      await frame.getByRole('heading', { name: 'Load', exact: true }).waitFor()
      assert.equal(await frame.getByText(/Adaptive load cap/).count(), 0)
    } finally {
      await page.close()
    }
  }
}
