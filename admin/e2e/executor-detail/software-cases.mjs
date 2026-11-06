import assert from 'node:assert/strict'
import { resolve } from 'node:path'

const software = { format: 1, installedVersion: '1.0.0', availableVersion: '1.0.1', automatic: false,
  channel: 'stable', phase: 'available', canInstall: true, sourceCommit: 'a'.repeat(40) }

/** The routed computer page uses its real query, POST and cache invalidation. */
export const verifySoftwareUpdates = async ({ browser, openContext, output, url, baseline }) => {
  for (const width of [1280, 390]) {
    const open = async (options = {}) => {
      const fixture = await openContext(browser, width, { presence: 'online',
        ...(baseline ? {} : { software: { ...software } }), ...options })
      const pending = new Set()
      fixture.page.on('request', request => pending.add(request.url()))
      fixture.page.on('requestfinished', request => pending.delete(request.url()))
      fixture.page.on('requestfailed', request => pending.delete(request.url()))
      try {
        await fixture.page.goto(`${url}/e2e/executor-detail/index.html`, { waitUntil: 'domcontentloaded' })
        await fixture.page.getByRole('heading', { name: 'Studio Mac', exact: true }).waitFor({ timeout: 90_000 })
      } catch (error) {
        console.error({ pendingRequests: [...pending].slice(0, 20), pageErrors: fixture.errors })
        await fixture.page.screenshot({ path: resolve(output, `software-load-failure-${width}.png`) })
        throw error
      }
      return fixture
    }
    const picture = async (page, state) => {
      await page.screenshot({ animations: 'disabled', fullPage: true,
        path: resolve(output, `software-${baseline ? 'before' : state}-${width}.png`) })
    }
    const main = await open({ failUpdate: true })
    if (baseline) {
      await picture(main.page, 'available')
      await main.context.close()
      continue
    }
    const panel = main.page.locator('[data-computer-software]')
    await panel.getByText('Version 1.0.0', { exact: true }).waitFor()
    await panel.getByText('Version 1.0.1 is available.', { exact: true }).waitFor()
    await picture(main.page, 'available')
    await panel.getByRole('button', { name: 'Update', exact: true }).click()
    await panel.getByRole('alert').getByText("Couldn't request the update.", { exact: false }).waitFor()
    await picture(main.page, 'request-failed')
    await panel.getByRole('button', { name: 'Update', exact: true }).click()
    await panel.getByText('Update requested. Waiting for this computer.', { exact: true }).waitFor()
    assert.equal(main.state.updatePosts, 2, 'retry posts one fixed request and recovers')
    assert.equal(await panel.getByRole('button', { name: 'Updating…', exact: true }).isDisabled(), true)
    await picture(main.page, 'requested')
    main.state.updateRequested = false
    main.state.software = { ...software, phase: 'waiting' }
    await main.page.reload()
    await main.page.getByText('Waiting for work on this computer to finish.', { exact: true }).waitFor()
    await picture(main.page, 'waiting')
    assert.deepEqual(main.errors, [])
    assert.deepEqual(main.state.unexpected, [])
    await main.context.close()
    for (const [name, options, text] of [
      ['shared', { pairedByViewer: false }, 'Version 1.0.0'],
      ['offline', { presence: 'offline' }, 'Last reported version. Connect this computer to check for updates.'],
      ['legacy', { software: undefined }, 'Version not reported'],
    ]) {
      const fixture = await open(options)
      const panel = fixture.page.locator('[data-computer-software]')
      await panel.getByText(text, { exact: true }).waitFor()
      assert.equal(await panel.getByRole('button').count(), 0, `${name} cannot request an installed update`)
      await picture(fixture.page, name)
      assert.deepEqual(fixture.errors, [])
      assert.deepEqual(fixture.state.unexpected, [])
      await fixture.context.close()
    }
  }
}
