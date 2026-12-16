import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { headerAction, openDialog, openPage, VIEWPORTS, assertNoSidewaysScroll } from './helpers.mjs'

const browser = await launchBrowser()
try {
  for (const { name, options } of VIEWPORTS) {
    const { dialog, context, page, errors } = await openDialog(browser, options, 'create')
    await dialog.locator('input[type="radio"][value="webhook"]').check()
    await dialog.locator('#webhook-source').selectOption('repository')
    const doorway = dialog.getByRole('link', { name: 'Open project channel' })
    await doorway.waitFor()
    assert.match(await doorway.getAttribute('href'), /^\/channels\/[^?]+\?repositorySetup=.+/)
    await dialog.getByText(/reply to the launch message/i).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Create trigger', exact: true }).count(), 0)
    await assertNoSidewaysScroll(page, name)
    assert.deepEqual(errors, [])
    await context.close()
    const dm = await openDialog(browser, options, 'create&private=1')
    await dm.dialog.locator('input[type="radio"][value="webhook"]').check()
    await dm.dialog.locator('#webhook-source').selectOption('repository')
    assert.equal(await dm.dialog.getByRole('link', { name: 'Open project channel' }).count(), 0)
    await dm.dialog.getByText('Choose a project channel to connect a repository.').waitFor()
    await dm.context.close()
    for (const state of ['waiting', 'verified', 'dm', 'member']) {
      const view = await openPage(browser, options, 'visibility&repository=' + state + (state === 'dm' ? '&private=1' : ''))
      const row = view.page.getByTestId('agent-trigger-row').filter({ hasText: 'Repository test' })
      await row.waitFor()
      assert.equal(await row.getByRole('button', { name: 'Resume' }).count(), state === 'verified' ? 1 : 0)
      await row.getByRole('link', { name: 'Repository test' }).click()
      if (state === 'member') {
        const deliveries = view.page.getByRole('table', { name: 'Recent deliveries' })
        await deliveries.getByText('#13 · Some repository details could not be verified', { exact: true }).waitFor()
        assert.equal(await view.page.getByRole('link', { name: /repair the sender|open verification ticket/i }).count(), 0)
        assert.equal(await view.page.getByRole('button', { name: /pause|delete|run now/i }).count(), 0)
        await assertNoSidewaysScroll(view.page, name)
        assert.deepEqual(view.errors, [])
        await view.context.close()
        continue
      }
      await view.page.getByText(state === 'verified' ? /Signed delivery verified/ : /Waiting for a signed test/).first().waitFor()
      await view.page.getByText('Comments, Checks', { exact: true }).waitFor()
      const proof = view.page.getByRole('link', { name: 'Open verification ticket' })
      assert.match(await proof.getAttribute('href'), /^\/projects\/[^/]+\/board\?task=.+/)
      const repair = view.page.getByRole('link', { name: /repair the sender/ })
      if (state === 'dm') assert.equal(await repair.count(), 0)
      else assert.match(await repair.getAttribute('href'), /\?repositorySetup=.+/)
      if (state === 'verified') {
        view.page.setDefaultTimeout(5_000)
        const deliveries = view.page.getByRole('table', { name: 'Recent deliveries' })
        await deliveries.getByText('#12 · Sent to the original writer', { exact: true }).waitFor()
        const partial = deliveries.getByRole('row').filter({ hasText: '#13 · Some repository details could not be verified' })
        await partial.waitFor()
        assert.equal(await partial.getByText('Delivered', { exact: true }).count(), 0)
        await view.page.getByText(/routes feedback to its original T3 Code session/).waitFor()
        await headerAction(view.page, 'Delete trigger')
        const confirm = view.page.getByRole('dialog', { name: 'Delete this trigger?' })
        await confirm.waitFor()
        assert.match(await confirm.innerText(), /#42.*https:\/\/api.example\/api\/triggers\/.+\?attempt=/s)
        await confirm.getByRole('button', { name: 'Cancel' }).click()
      }
      await assertNoSidewaysScroll(view.page, name)
      assert.deepEqual(view.errors, [])
      await view.context.close()
    }
    console.log(name, 'repository setup and proof passed')
  }
} finally { await browser.close() }
