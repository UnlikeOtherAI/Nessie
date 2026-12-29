import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const checkGmailDecision = async (page) => {
  await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&page=1&at=/gmail-approval`)
  const card = page.getByTestId('approval-gate')
  const always = card.getByTestId('approval-gate-always')
  const duration = card.getByRole('combobox')
  const writes = async () => JSON.parse(await page.getByTestId('gmail-approval-writes').textContent())
  const checkBusy = async (busy) => {
    for (const control of [always, duration, card.getByTestId('approval-gate-approve'), card.getByTestId('approval-gate-cancel')]) {
      assert.equal(await control.isDisabled(), busy, await control.innerText())
    }
  }
  const rule = { kind: 'rule', body: {
    approvalId: '73000000-0000-4000-8000-000000000031', duration: 'today', mode: 'always',
  } }
  await card.getByTestId('mailbox-send-approval-preview').waitFor()
  await checkBusy(false)
  await duration.selectOption('today')
  await always.click()
  const refuse = page.getByRole('button', { name: 'Refuse mock rule' })
  await refuse.waitFor()
  await checkBusy(true)
  assert.deepEqual(await writes(), [rule])
  await refuse.click()
  await page.getByTestId('approval-gate-always').and(page.locator(':enabled')).waitFor()
  await checkBusy(false)
  assert.equal(await duration.inputValue(), 'today')
  assert.deepEqual(await writes(), [rule])
  await always.click()
  await page.getByRole('button', { name: 'Complete mock rule' }).click()
  const complete = page.getByRole('button', { name: 'Complete mock decision' })
  await complete.waitFor()
  await checkBusy(true)
  await complete.click()
  await card.getByText('Action approved', { exact: true }).waitFor()
  assert.equal(await card.getByRole('button').count(), 0)
  assert.deepEqual(await writes(), [rule, rule, { kind: 'decision', body: { resolution: 'approved' } }])
}
