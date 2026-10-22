import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { inspectedControl } from './observation-turn.mjs'

const currentControl = (input, name) => {
  const inventory = JSON.parse(input.page.text.split('\n\nPage:\n')[0].slice('Controls:\n'.length))
  const matches = inventory.controls.filter((control) => control.name === name || control.name === `${name} *`)
  assert.equal(matches.length, 1, `Expected one current visible control: ${name}`)
  return matches[0].ref
}

/** Real list/editor/facades/navigation and SDK; upstream model answers remain controlled. */
export const verifySiteAgentNavigation = async ({ page, origin, queue, requests, frameForPage, directory, width }) => {
  await page.goto(`${origin}/admin/site-agents?fixtureList=1`)
  await page.getByRole('button', { name: 'Open Journey product', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
  await page.getByRole('tab', { name: 'Chat', exact: true }).click()
  const frame = await frameForPage(page)
  await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
  const originalFrameId = await frame.evaluate(() => window.__frameFixtureId)
  const goal = 'Otevři Journey product, změň název na Journey reviewed, ulož a vrať mě na seznam.'
  const first = requests.length
  const inspect = { reply: '', action: { name: 'page_inspect', arguments: {} } }
  queue.push(inspect,
    (input) => ({ reply: 'Prior-page detail that must not survive navigation.',
      action: { name: 'page_click', arguments: { ref: inspectedControl(input, 'Open Journey product') } } }),
    async (input) => {
      assert.equal(input.page.routeTemplate, '/admin/site-agents/:installationId')
      assert.equal(await page.getByRole('tab', { name: 'Chat' }).count(), 1,
        'Chat must stay open on the editor after navigation')
      assert.equal(input.messages.some((message) => message.content.includes('Prior-page detail')), false)
      assert.equal(input.messages.filter((message) => message.role === 'user').at(-1)?.content, goal)
      assert.equal(input.messages.every((message) => message.role === 'user'), true)
      assert.ok(input.progress?.some((step) => step.fromRouteTemplate === '/admin/site-agents'
        && step.toRouteTemplate === '/admin/site-agents/:installationId'))
      return { reply: '', action: { name: 'page_fill', arguments: {
        fields: [{ ref: currentControl(input, 'Product name'), value: 'Journey reviewed' }],
      } } }
    },
    (input) => {
      assert.equal(input.result?.status, 'dispatched')
      return { reply: '', action: { name: 'page_click', arguments: { ref: currentControl(input, 'Save changes') } } }
    },
    (input) => {
      assert.ok(input.page.text.includes('Changes saved.'))
      return { reply: '', action: { name: 'page_back', arguments: {} } }
    },
    (input) => {
      assert.equal(input.page.routeTemplate, '/admin/site-agents')
      assert.ok(input.page.text.includes('Journey reviewed'))
      assert.equal(input.messages.some((message) => message.content.includes('Prior-page detail')), false)
      assert.ok(input.progress?.some((step) => step.action === 'page_back'
        && step.fromRouteTemplate === '/admin/site-agents/:installationId'
        && step.toRouteTemplate === '/admin/site-agents'))
      return { reply: 'Název je uložený a seznam je otevřený.' }
    })
  await frame.getByRole('textbox', { name: 'Message', exact: true }).fill(goal)
  await frame.getByRole('button', { name: 'Send', exact: true }).click()
  await frame.getByText('Název je uložený a seznam je otevřený.', { exact: true }).waitFor({ state: 'attached' })
    .catch(async (error) => { throw new Error(JSON.stringify({ route: page.url(),
      rounds: requests.slice(first).map((request) => ({ route: request.page.routeTemplate,
        result: request.result?.name, status: request.result?.status, error: request.result?.error })),
      queued: queue.length,
      originalFrameId,
      frameId: await frame.evaluate(() => window.__frameFixtureId).catch(() => 'missing'),
      alert: await frame.getByRole('alert').allTextContents().catch(() => []),
      messageVisible: await frame.getByRole('textbox', { name: 'Message' }).isVisible().catch(() => false),
      tabs: await page.getByRole('tab').allTextContents().catch(() => []),
      panel: await page.locator('[data-nessie-assistant-panel]').first()
        .evaluate((element) => ({ hidden: element.hidden,
          display: getComputedStyle(element).display })).catch(() => null),
      writes: await page.evaluate(() => window.__siteAgentJourneyFixture.writes).catch(() => []),
      events: await page.evaluate(() => window.__siteAgentJourneyFixture.events).catch(() => []),
    }), { cause: error }) })
  await frame.getByRole('textbox', { name: 'Message', exact: true }).waitFor({ state: 'visible' })
  assert.equal(await page.getByRole('tab', { name: 'Chat', exact: true }).getAttribute('aria-selected'), 'true')
  await frame.getByRole('button', { name: 'Send', exact: true, includeHidden: true }).waitFor({ state: 'attached' })
  assert.equal(requests.length - first, 6)
  assert.equal(await frame.getByRole('alert').count(), 0)
  await page.getByRole('button', { name: 'Open Journey reviewed', exact: true }).waitFor()
  const writes = await page.evaluate(() => window.__siteAgentJourneyFixture.writes)
  assert.equal(writes.length, 1, 'The model must submit the editor once, then observe its visible result')
  assert.ok(writes[0].startsWith('PATCH /api/site-agents/'))
  if (!await frame.getByRole('textbox', { name: 'Message', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Help and chat', exact: true }).click()
    await page.getByRole('tab', { name: 'Chat', exact: true }).click()
  }
  await page.screenshot({ path: resolve(directory, `actual-list-editor-navigation-${width}.png`), animations: 'disabled' })
  return frame
}
