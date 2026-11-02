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

// Coverage has its own independent inventory round trip. Do not reuse its refs
// after that round trip: a legitimate business update may have retired them.
// Inspect and dispatch together; never retry an action or weaken the live fence.
const executeObserved = (page, name, operation, value) => page.evaluate(async ({ name, operation, value }) => {
  const { tools } = window.__siteAgentClientsFixture
  const snapshot = await tools.inspect()
  if (snapshot.status !== 'observed') return snapshot
  const control = snapshot.value.controls.find((item) => item.name === name
    && (operation === 'click' ? item.role === 'button' : item.operations?.includes('fill')))
  if (!control?.ref) return { status: 'failed', error: 'observed_control_missing' }
  return tools.execute(operation === 'click' ? 'page_click' : 'page_fill', operation === 'click'
    ? { ref: control.ref } : { fields: [{ ref: control.ref, value }] })
}, { name, operation, value })

export const siteAgentClick = async (page, name) => {
  await assertSiteAgentCoverage(page, `before click ${name}`, { role: 'button', name })
  const result = await executeObserved(page, name, 'click')
  if (result.status !== 'dispatched') throw new Error(`WebMCP click failed for ${name}: ${JSON.stringify(result)}`)
}

export const siteAgentFill = async (page, name, value) => {
  await assertSiteAgentCoverage(page, `before fill ${name}`, { name, operation: 'fill' })
  const result = await executeObserved(page, name, 'fill', value)
  if (result.status !== 'dispatched') throw new Error(`WebMCP fill failed for ${name}: ${JSON.stringify(result)}`)
}
