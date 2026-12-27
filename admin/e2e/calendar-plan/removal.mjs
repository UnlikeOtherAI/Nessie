import assert from 'node:assert/strict'
import { en } from './browser.mjs'

export const openRemoval = async page => {
  const action = page.getByRole('button', { name: en.edit.remove, exact: true })
  if (!await action.isVisible()) await page.getByRole('button', { name: /more/iu }).last().click()
  await action.or(page.getByRole('menuitem', { name: en.edit.remove, exact: true })).first().click()
  const asking = page.getByRole('dialog').filter({ has: page.getByTestId('confirm-dialog-confirm') })
  await asking.waitFor()
  return asking
}

/** Never remove anything here, even if a regression sends a broader request. */
export const checkRemovalScope = async (page, eventId) => {
  const requests = []
  const pattern = '**/api/v1/comms/calendars/events/**'
  const intercept = async route => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const url = new URL(route.request().url())
    requests.push([url.pathname, url.searchParams.get('scope')])
    await route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'refused by the journey' } } })
  }
  await page.route(pattern, intercept)
  try {
    for (const choice of [en.scope.all, en.scope.following, null]) {
      const asking = await openRemoval(page)
      const one = asking.getByRole('radio', { name: en.scope.one, exact: true })
      const picker = asking.getByRole('button', { name: en.scope.askRemove, exact: true })
      await one.or(picker).first().waitFor()
      if (await one.isVisible()) {
        assert.equal(await one.getAttribute('aria-checked'), 'true')
        if (choice) {
          const radio = asking.getByRole('radio', { name: choice, exact: true })
          await radio.click()
          assert.equal(await radio.getAttribute('aria-checked'), 'true')
        }
      } else {
        assert.ok((await picker.innerText()).includes(en.scope.one))
        if (choice) {
          await picker.click()
          await page.getByText(choice, { exact: true }).last().click()
          await picker.getByText(choice, { exact: true }).waitFor()
        }
      }
      if (choice === en.scope.following) await page.keyboard.press('Escape')
      else {
        if (!choice) {
          assert.deepEqual(requests, [])
          await asking.getByTestId('confirm-dialog-confirm').click()
          await asking.getByRole('alert').waitFor()
          assert.deepEqual(requests, [[`/api/v1/comms/calendars/events/${eventId}`, 'one']])
        }
        await asking.getByTestId('confirm-dialog-cancel').click()
      }
      await asking.waitFor({ state: 'detached' })
    }
  } finally {
    await page.unroute(pattern, intercept)
  }
}
