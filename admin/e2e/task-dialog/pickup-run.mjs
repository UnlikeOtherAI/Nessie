import assert from 'node:assert/strict'

const assignButton = (page) => page.getByRole('button', { name: 'Assign to Perf agent', exact: true })
const assignment = {
  method: 'POST',
  path: '/api/v1/tasks/10000000-0000-4000-8000-000000000006/assign',
  body: { assigneeAgentId: '30000000-0000-4000-8000-000000000001', assigneeUserId: null },
}

export async function runPickupProofs({ browser, calls, open, routeBytes }) {
  const writes = async (page) => (await calls(page)).filter(row => row.method !== 'GET')
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      hasTouch: width === 390, isMobile: width === 390, viewport: { height: 900, width },
    })
    try {
      await routeBytes(context)
      for (const scenario of ['success', 'retry', 'both-fail']) {
        const retry = scenario !== 'success'
        const query = new URLSearchParams({ scenario: 'details', work: 'skipped-assignable' })
        if (retry) query.set('assignFailOnce', '1')
        if (scenario === 'both-fail') query.set('fail', assignment.path.replace('/assign', '/dependencies'))
        const page = await open(context, query.toString())
        const dependencies = page.getByRole('region', { name: 'Depends on', exact: true })
        const dependencyRetry = dependencies.getByRole('button', { name: 'Retry', exact: true })
        if (scenario === 'both-fail') await dependencyRetry.waitFor()
        else await dependencies.getByText('This ticket depends on no other tickets.', { exact: true }).waitFor()
        const assign = assignButton(page)
        await assign.waitFor()
        assert.deepEqual(await writes(page), [], 'opening the ticket must not assign it')
        await assign.focus()
        await assign.press('Enter')
        if (retry) {
          const retryButton = page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
          await retryButton.waitFor()
          assert.deepEqual(await writes(page), [assignment])
          await retryButton.click()
        }
        await page.waitForFunction(expected =>
          window.taskDialogCalls.filter(row => row.method === 'POST' && row.path.endsWith('/assign')).length >= expected,
        retry ? 2 : 1)
        await page.getByText('Saved', { exact: true }).waitFor()
        assert.deepEqual(await writes(page), retry ? [assignment, assignment] : [assignment])
        await page.close()
      }
      for (const query of ['scenario=viewer&work=skipped-assignable', 'scenario=details&work=skipped']) {
        const page = await open(context, query)
        await page.getByTestId('ticket-work-skip').waitFor()
        assert.equal(await assignButton(page).count(), 0, query)
        assert.deepEqual(await writes(page), [])
        await page.close()
      }
      console.log(`Ticket pickup at ${width}px passed opening, assignment, retry and read-only checks.`)
    } finally {
      await context.close()
    }
  }
}
