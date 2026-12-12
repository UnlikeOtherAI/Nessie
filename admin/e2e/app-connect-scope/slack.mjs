import assert from 'node:assert/strict'

/**
 * Slack in the connector journey: the agent's card opens the Slack page, and
 * until the operator enables posting (`NESSIE_SLACK_POSTING_ENABLED`, sent as
 * `slackPosting` on `GET /api/v1/comms/providers`) the page and its Verified card
 * say posting is not available yet. The card's catalogue copy is true either way.
 */
export const checkSlack = async (page, { capture, fixture, openIntegration, width }) => {
  // Slack is built in too: its card opens the Slack page, where the person signs in.
  await page.goto(`${fixture}?view=builtin&connector=odoo&builtin=slack`)
  await openIntegration.waitFor()
  assert.equal((await openIntegration.innerText()).trim(), 'Connect Slack')
  await page.getByText('once posting is switched on and you approve.', { exact: false }).waitFor()
  await page.getByTestId('app-setup-trust').getByText('Built into Nessie').waitFor()
  await capture(page, `slack-builtin-card-${width}`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await openIntegration.click()
  await page.waitForURL((url) => url.pathname === '/admin/apps/integrations/slack')
  // Until the operator enables posting, the Slack page and its shelf card say it is not available yet.
  const POSTING_OFF = 'Posting as you is not available yet: the Nessie operator has to enable it first.'
  const POSTING_ON = 'They post as you only after you approve each message.'
  await page.goto(`${fixture}?view=slack-page`)
  await page.getByTestId('integration-slack').waitFor()
  await page.getByText(POSTING_OFF, { exact: false }).waitFor()
  assert.equal(await page.getByText(POSTING_ON, { exact: false }).count(), 0)
  await page.getByRole('button', { name: 'Connect Slack', exact: false }).first().waitFor()
  await capture(page, `slack-page-posting-off-${width}`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.goto(`${fixture}?view=slack-page&slackPosting=1`)
  await page.getByText(POSTING_ON, { exact: false }).waitFor()
  assert.equal(await page.getByText(POSTING_OFF, { exact: false }).count(), 0)
  await page.goto(`${fixture}?view=shelf`)
  await page.getByTestId('integration-slack')
    .getByText('Agents search and read your imported Slack messages. Posting is not available yet.', { exact: true })
    .waitFor()
}
