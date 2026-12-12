import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, '.artifacts', 'portrait-card')
await mkdir(output, { recursive: true })
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const fixture = `${ADMIN_URL}/e2e/finance-cards/index.html?scenario=portrait`
    await page.goto(fixture)
    const card = page.getByTestId('portrait')
    const generate = card.getByRole('button', { name: 'Generate avatar' })
    await card.getByRole('heading', { name: 'What would you like me to look like?' }).waitFor()
    assert.equal(await generate.isEnabled(), false)
    assert.equal(await card.getByRole('radio').count(), 4)
    await card.getByText('Illustrated person', { exact: true }).click()
    await card.getByLabel('Gender').selectOption('woman')
    await card.getByLabel('Hair colour').selectOption('auburn')
    await card.getByLabel('Skin colour').selectOption('deep')
    await card.getByLabel('Anything specific?', { exact: false }).fill('Round glasses')
    await card.getByText('Real person', { exact: true }).click()
    assert.equal(await card.getByRole('combobox').count(), 3)
    assert.equal(await card.getByLabel('Hair colour').inputValue(), 'auburn')
    await card.getByText('Character', { exact: true }).click()
    assert.equal(await card.getByRole('combobox').count(), 0)
    await card.getByRole('textbox', { name: 'Character' }).fill('A friendly little robot')
    await card.getByText('Abstract', { exact: true }).click()
    assert.equal(await card.getByRole('textbox').count(), 0)
    await card.getByText('Illustrated person', { exact: true }).click()
    await card.locator('img').evaluateAll(async (images) => {
      await Promise.all(images.map((image) => image.decode()))
    })
    await card.screenshot({ path: resolve(output, `picker-${width}.png`) })
    await card.getByText('Abstract', { exact: true }).click()
    await generate.click()
    await card.getByText('Avatar saved.', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.__financePosts[0].body.values), { portraitStyle: 'abstract' })

    await page.goto(fixture)
    await card.getByRole('button', { name: 'Use default' }).click()
    await card.getByText('The default icon is in use.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => 'values' in window.__financePosts[0].body), false)

    await page.goto(`${fixture}&portraitOutcome=failed`)
    await card.getByText('Abstract', { exact: true }).click()
    await generate.click()
    await card.getByText('Couldn’t generate the avatar. Ask the agent to try again.', { exact: true }).waitFor()
    console.log(`PASS portrait card ${width}px: four styles, shared human controls, save, default, and generation failure`)
    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
