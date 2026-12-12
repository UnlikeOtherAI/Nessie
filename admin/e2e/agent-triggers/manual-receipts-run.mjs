import assert from 'node:assert/strict'
import { openPage } from './helpers.mjs'

const receipt = 'Private manual start'
const action = (page) => page.getByRole('button', { name: receipt, exact: true })

export const manualReceiptJourneys = async (browser, options) => {
  for (const source of ['project-manager', 'workflow']) {
    const { context, errors, page } = await openPage(browser, options, `receipt-${source}`)
    try {
      await action(page).click()
      await page.getByRole('heading', { name: receipt, exact: true }).waitFor()
      await page.getByText('Only you can see this start receipt in this team.', { exact: true }).waitFor()
      await page.getByRole('table', { name: 'Recent deliveries' }).getByText('Delivered', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }

  const { context, errors, page } = await openPage(browser, options, 'receipt-index')
  try {
    await page.getByText(receipt, { exact: true }).waitFor()
    await page.getByText('Legacy manual rule', { exact: true }).click()
    await page.getByRole('heading', { name: 'Legacy manual rule', exact: true }).waitFor()
    assert.equal(await page.getByText(receipt, { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  for (const viewer of ['peer-admin', 'sibling-team']) {
    for (const source of ['workflow', 'project-manager', 'index', 'detail']) {
      const { context, errors, page } = await openPage(browser, options, `receipt-${source}&receipt-viewer=${viewer}`)
      try {
        if (source === 'detail') {
          await page.getByText('Triggers could not be loaded.').waitFor()
        } else if (source === 'index') {
          await page.getByText('Legacy manual rule', { exact: true }).waitFor()
        } else if (source === 'workflow') {
          await page.getByRole('heading', { name: /Run 60000000/i }).waitFor()
        } else {
          await page.getByRole('heading', { name: 'Project Manager conversation' }).waitFor()
        }
        assert.equal(await page.getByText(receipt, { exact: true }).count(), 0)
        assert.deepEqual(errors, [])
      } finally {
        await context.close()
      }
    }
  }
}
