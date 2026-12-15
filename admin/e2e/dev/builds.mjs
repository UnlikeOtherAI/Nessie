import assert from 'node:assert/strict'
import { clickTab } from '../navigation/lib/page.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const checkBuilds = async browser => {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } })
    const base = ADMIN_URL + '/e2e/dev/index.html?page=machines'
    await page.goto(base)
    await clickTab(page, 'What to show about the machines', 'Builds')
    const fleet = page.getByTestId('dev-builds')
    await fleet.getByText('desktop-bundle').click()
    await page.getByText('5h 12m', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('Looks stalled', { exact: true }).count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByRole('button', { name: 'Stop build', exact: true }).click()
    const dialog = page.getByRole('dialog')
    assert.ok(await dialog.getByText('Keep running').evaluate(node => node === document.activeElement))
    assert.ok(await dialog.getByTestId('confirm-dialog-confirm').isDisabled())
    await dialog.getByText('Keep running').click()
    await page.getByRole('button', { name: 'Ask your assistant' }).click()
    await page.getByTestId('build-question').getByText(/Check Builderella build job_/).waitFor()
    await page.goto(base + '&state=first')
    await clickTab(page, 'What to show about the machines', 'Builds')
    await fleet.getByText(/No Builderella connection/).waitFor()
    assert.equal(await fleet.getByTestId('build-guide').getAttribute('href'), 'https://nessie.works/docs/dev#builderella')
    await page.goto(ADMIN_URL + '/e2e/dev/index.html?page=builds&builds=restricted')
    await fleet.getByText(/check your access to the project/).waitFor()
    assert.equal(await fleet.getByText('api-test-agents').count(), 0)
    await page.goto(ADMIN_URL + '/e2e/dev/index.html?page=builds')
    await fleet.getByText('api-test-agents', { exact: true }).last().click()
    await page.getByText(/Builderella reports no output/).waitFor()
    await page.getByRole('button', { name: 'Stop build', exact: true }).click()
    await dialog.getByTestId('confirm-dialog-confirm').click()
    await page.getByText('Stopping', { exact: true }).waitFor()
    await page.goto(ADMIN_URL + '/e2e/dev/index.html?page=builds&builds=readonly')
    await fleet.getByRole('button', { name: 'linux-check', exact: true }).click()
    await page.getByText(/Every reported obstacle is permanent/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Remove from queue' }).count(), 0)
    await page.goto(ADMIN_URL + '/e2e/dev/index.html?page=builds&builds=changed')
    await fleet.getByRole('button', { name: 'api-test-agents', exact: true }).click()
    await page.getByRole('button', { name: 'Stop build', exact: true }).click()
    await dialog.getByTestId('confirm-dialog-confirm').click()
    await page.getByText(/The build or your access changed/).waitFor()
    await page.close()
  }
}
