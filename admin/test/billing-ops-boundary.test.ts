import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertTranslationCall } from './support/localization-assertions'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('customer credits page cannot import Nessie operational billing logic', () => {
  const source = readSource('../src/pages/TokenUsagePage.tsx')

  assert.match(source, /UoaBillingCreditsPanel/)
  assert.match(source, /UoaBillingRecurringAddonsPanel/)
  assert.match(source, /UoaBillingStatementPanel/)
  assert.doesNotMatch(source, /\/api\/v1\/billing-platform\/ledger\//)
  assert.doesNotMatch(source, /BudgetManager/)
  assert.doesNotMatch(source, /PricingManager/)
  assert.doesNotMatch(source, /Estimated Cost/)
  assert.doesNotMatch(source, /Monthly Projection/)
})

test('local calculations remain on the owner-only operations surfaces', () => {
  // Usage and limits keeps local usage and budgets; its breakdowns moved to
  // Advanced › Telemetry and its prices to Advanced › Model pricing (plan §6.4).
  const pages = {
    pricing: readSource('../src/pages/admin/ModelPricingPage.tsx'),
    telemetry: readSource('../src/pages/admin/TelemetryPage.tsx'),
    usage: readSource('../src/pages/admin/UsagePage.tsx'),
  }
  const facade = `${readSource('../src/facades/usage/hooks.ts')}\n${readSource('../src/facades/usage/telemetry.ts')}`
  const router = readSource('../src/router.tsx')
  // The ADMIN_NAV table itself moved to admin-nav-items.tsx (06-F1);
  // AdminSidebarNav.tsx is the component that renders it.
  const navigation = readSource(
    '../src/layouts/admin-shell/admin-nav-items.tsx',
  )

  // The refusal sentence moved into the shared <OwnerGate>; what this line
  // pins is that each page is still owner-gated, not where the words live.
  for (const [name, source] of Object.entries(pages)) {
    assert.match(source, /<OwnerGate>/, `${name} is owner-gated`)
    assert.doesNotMatch(source, /\/api\/v1\/billing-platform\/billing\//, `${name} reads no billing projection`)
    assert.doesNotMatch(source, /UoaBilling/, `${name} renders no billing panel`)
  }
  assert.match(pages.usage, /LocalUsageSection/)
  assert.match(pages.usage, /BudgetsSection/)
  assert.doesNotMatch(pages.usage, /TelemetrySections|PricingDialog/)
  assert.match(facade, /\/api\/v1\/billing-platform\/ledger\/usage/)
  assert.match(facade, /\/api\/v1\/billing-platform\/ledger\/tokens\/summary/)
  assert.doesNotMatch(facade, /\/api\/v1\/billing-platform\/billing\//)

  assert.match(router, /path: '\/admin\/usage', element: lazyElement\(UsagePage/)
  assert.match(router, /path: '\/admin\/advanced\/telemetry', element: lazyElement\(TelemetryPage/)
  assert.match(router, /path: '\/admin\/advanced\/pricing', element: lazyElement\(ModelPricingPage/)
  for (const [path, label] of [
    ['/admin/usage', 'Usage and limits'],
    ['/admin/advanced/pricing', 'Model pricing'],
    ['/admin/advanced/telemetry', 'Telemetry'],
  ]) {
    assert.match(
      navigation,
      new RegExp(`path: '${path.replace(/\//g, '\\/')}',[\\s\\S]{0,120}label: '${label}',[\\s\\S]{0,120}ownerOnly: true`),
    )
  }
})

test('local usage says what it is and never how it is built', () => {
  // Plan §9: the "Internal operations only" card and the statement
  // architecture notes were written for developers; the two-page split says
  // it. Every dollar figure on these pages is labelled an estimate (§10.12).
  const sources = [
    '../src/pages/admin/UsagePage.tsx',
    '../src/pages/admin/TelemetryPage.tsx',
    '../src/pages/admin/ModelPricingPage.tsx',
    '../src/components/features/usage/LocalUsageSection.tsx',
    '../src/components/features/usage/TelemetrySections.tsx',
    '../src/components/features/billing/UoaBillingStatementPanel.tsx',
  ].map(readSource)
  for (const source of sources) {
    assert.doesNotMatch(source, /Internal operations only/)
    assert.doesNotMatch(source, /UnlikeOtherAI billing/)
    assert.doesNotMatch(source, /header: 'Cost'|label="Estimated Cost"|label="Total Tokens"/)
  }
  const usage = readSource('../src/components/features/usage/LocalUsageSection.tsx')
  assertTranslationCall(usage, 'operations', 'telemetry.estimatedCost', /Estimated cost/)
  assertTranslationCall(usage, 'operations', 'telemetry.localUsage.totalDescription', /an estimated/)
})

test('integration product surfaces do not expose local usage summaries', () => {
  const route = readSource('../../api/src/sections/integrations/routes/integrations/products.ts')
  const rows = readSource('../../api/src/sections/integrations/services/integration-product-rows.ts')
  const schema = readSource('../../packages/schemas/src/integrations.ts')
  const service = readSource('../../api/src/sections/integrations/services/integrations.ts')

  assert.doesNotMatch(route, /usageSummary/)
  assert.doesNotMatch(rows, /usageSummary|product_usage_/)
  assert.doesNotMatch(schema, /ProductUsageSummaryRecord|usageSummary/)
  assert.doesNotMatch(service, /connector_usage_events|product_usage/)
})
