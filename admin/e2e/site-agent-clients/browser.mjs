import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { inspectWithTransientRetry } from './inspect.mjs'

export const installSiteAgentFixture = async (page) => {
  await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
  await page.waitForFunction(() => window.__siteAgentClientsFixture)
}

export const inspectSiteAgent = async (page) => {
  const installed = await page.evaluate(() => Boolean(window.__siteAgentClientsFixture)).catch(() => false)
  if (!installed) {
    await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
    await page.waitForFunction(() => window.__siteAgentClientsFixture)
  }
  return inspectWithTransientRetry(() => page.evaluate(() => window.__siteAgentClientsFixture.inspectWithInventory()))
}

export const assertSiteAgentCoverage = async (page, label, expected) => {
  await inspectSiteAgent(page)
  try {
    await page.waitForFunction((target) => {
      const controls = window.__siteAgentClientsFixture.coverageInventory().supported
      return target
        ? controls.some((control) => (!target.role || control.role === target.role)
          && control.name === target.name && (!target.operation || control.operations.includes(target.operation)))
        : controls.length > 0
    }, expected ?? null, { timeout: 25_000 })
  } catch (error) {
    // Report the live inventory at the failed gate too; the strict exact-name
    // check below must not hide whether the control was absent or differently named.
    const receipt = await inspectSiteAgent(page).catch((inspectionError) => ({
      snapshot: { status: 'unavailable', error: String(inspectionError) }, inventory: { supported: [] },
    }))
    const diagnostic = {
      label,
      expected,
      status: receipt.snapshot?.status,
      inspectionError: receipt.snapshot?.error,
      supported: receipt.inventory?.supported?.slice(0, 80).map(({ role, name, operations }) => ({
        role, name: String(name).slice(0, 160), operations,
      })),
      omittedSupported: Math.max(0, (receipt.inventory?.supported?.length ?? 0) - 80),
    }
    console.error(`WebMCP readiness diagnostic: ${JSON.stringify(diagnostic)}`)
    throw error
  }
  const { snapshot, inventory } = await inspectSiteAgent(page)
  let coverage
  try {
    coverage = await assertAdvertisedCoverage(page, snapshot, label, () => inventory)
  } catch (error) {
    // Keep a mismatch useful without dumping message bodies or editable values.
    // The synthetic route fixture makes visible accessible names safe evidence.
    const observed = snapshot.value?.controls ?? []
    const unmatched = inventory.supported.filter((candidate) => !observed.some((control) =>
      control.role === candidate.role && control.name === candidate.name))
    const diagnostic = { label, status: snapshot.status, error: snapshot.error,
      truncated: snapshot.value?.truncated, supportedCount: inventory.supported.length,
      unmatched: unmatched.slice(0, 30).map(({ role, name }) => ({ role, name: String(name).slice(0, 160) })),
      observed: observed.slice(0, 80).map(({ role, name }) => ({ role, name: String(name).slice(0, 160) })),
      omittedObserved: Math.max(0, observed.length - 80),
    }
    console.error(`WebMCP coverage diagnostic: ${JSON.stringify(diagnostic)}`)
    throw error
  }
  return { snapshot, coverage }
}

export const siteAgentClick = async (page, name) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before click ${name}`, { role: 'button', name })).snapshot
  const control = snapshot.value.controls.find((item) => item.role === 'button' && item.name === name)
  if (!control?.ref) throw new Error(`No live WebMCP ref for ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentClientsFixture.tools.execute('page_click', { ref }), control.ref)
  if (result.status !== 'dispatched') throw new Error(`WebMCP click failed for ${name}: ${JSON.stringify(result)}`)
}

export const siteAgentFill = async (page, name, value) => {
  const snapshot = (await assertSiteAgentCoverage(page, `before fill ${name}`, { name, operation: 'fill' })).snapshot
  const control = snapshot.value.controls.find((item) => item.name === name && item.operations?.includes('fill'))
  if (!control?.ref) throw new Error(`No live WebMCP fill ref for ${name}`)
  const result = await page.evaluate(({ ref, value: nextValue }) => window.__siteAgentClientsFixture.tools.execute('page_fill',
    { fields: [{ ref, value: nextValue }] }), { ref: control.ref, value })
  if (result.status !== 'dispatched') throw new Error(`WebMCP fill failed for ${name}: ${JSON.stringify(result)}`)
}
