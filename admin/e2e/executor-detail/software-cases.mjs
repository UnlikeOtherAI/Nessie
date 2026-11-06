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
        const response = await fixture.page.goto(`${url}/e2e/executor-detail/index.html`, { waitUntil: 'domcontentloaded' })
        if (process.env.NAV_E2E_ADMIN_MODE !== 'preview') assert.ok((await response.text()).includes('@vite/client'))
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
    await panel.getByRole('button', { name: 'Update to 1.0.1', exact: true }).click()
    await panel.getByRole('alert').getByText("Couldn't request the update.", { exact: false }).waitFor()
    await picture(main.page, 'request-failed')
    await panel.getByRole('button', { name: 'Update to 1.0.1', exact: true }).click()
    await panel.getByText('Version 1.0.1 requested. Waiting for Studio Mac.', { exact: true }).waitFor()
    assert.equal(main.state.updatePosts, 2, 'retry posts one fixed request and recovers')
    assert.equal(await panel.getByRole('button', { name: 'Update pending', exact: true }).isDisabled(), true)
    await picture(main.page, 'requested')
    main.state.updateRequested = false
    main.state.software = { ...software, phase: 'waiting' }
    await main.page.reload()
    await main.page.getByText('Version 1.0.1 is waiting for work on Studio Mac to finish.', { exact: true }).waitFor()
    await picture(main.page, 'waiting')
    assert.deepEqual(main.errors, [])
    assert.deepEqual(main.state.unexpected, [])
    await main.context.close()
    for (const [name, options, text] of [
      ['shared', { pairedByViewer: false }, 'Only the person who connected this computer can request an update from Nessie.'],
      ['offline', { presence: 'offline' }, 'Last reported version. Updates can be checked and installed when Studio Mac is back online.'],
      ['legacy', { software: undefined }, 'Version unknown'],
      ['automatic', { software: { ...software, automatic: true } }, 'Updates install automatically.'],
    ]) {
      const fixture = await open(options)
      const panel = fixture.page.locator('[data-computer-software]')
      await panel.getByText(text, { exact: true }).waitFor()
      assert.equal(await panel.getByRole('button').count(), name === 'automatic' ? 1 : 0,
        `${name} exposes only the owner's supported update action`)
      await picture(fixture.page, name)
      assert.deepEqual(fixture.errors, [])
      assert.deepEqual(fixture.state.unexpected, [])
      await fixture.context.close()
    }
  }
}
