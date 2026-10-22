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
  assert.doesNotMatch(source, /\/api\/ledger\//)
  assert.doesNotMatch(source, /BudgetManager/)
  assert.doesNotMatch(source, /PricingManager/)
  assert.doesNotMatch(source, /Estimated Cost/)
  assert.doesNotMatch(source, /Monthly Projection/)
})

test('customer credit limits and private operational telemetry retain separate gates', () => {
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

  for (const [name, source] of Object.entries({
    pricing: pages.pricing, telemetry: pages.telemetry,
  })) {
    assert.match(source, /<SuperAdminGate>/, `${name} is instance-operator-gated`)
    assert.doesNotMatch(source, /\/api\/billing\//, `${name} reads no billing projection`)
    assert.doesNotMatch(source, /UoaBilling/, `${name} renders no billing panel`)
  }
  assert.match(pages.usage, /CreditBudgetsSection/)
  assert.match(pages.usage, /StorageQuotasSection/)
  assert.match(pages.usage, /isSuperAdmin \? <LocalUsageSection/)
  assert.doesNotMatch(pages.usage, /TelemetrySections|PricingDialog/)
  assert.match(facade, /\/api\/ledger\/usage/)
  assert.match(facade, /\/api\/ledger\/tokens\/summary/)
  assert.doesNotMatch(facade, /\/api\/billing\//)

  assert.match(router, /path: '\/admin\/usage', element: lazyElement\(UsagePage/)
  assert.match(router, /path: '\/admin\/advanced\/telemetry', element: lazyElement\(TelemetryPage/)
  assert.match(router, /path: '\/admin\/advanced\/pricing', element: lazyElement\(ModelPricingPage/)
  assert.match(navigation, /path: '\/admin\/advanced\/pricing',[\s\S]{0,150}isSuperAdmin/)
  assert.match(navigation, /path: '\/admin\/advanced\/telemetry',[\s\S]{0,150}isSuperAdmin/)
  assert.match(navigation, /path: '\/admin\/usage',[\s\S]{0,150}canManageBilling/)
})

test('credit-budget creation cannot trigger a native required-field bubble', () => {
  const source = readSource('../src/components/features/usage/CreditBudgetsSection.tsx')

  // Budget creation is intentionally a button-driven autosave surface rather
  // than a submit form: the add action stays disabled until its cap is present.
  assert.match(source, /<Input aria-label=\{t\('budgets\.limitLabel'\)\} inputMode="decimal" required/)
  assert.match(source, /const canAdd = !\(isCapped\(form\.mode\) && !form\.limit_credits\?\.trim\(\)\)/)
  assert.match(source, /<button className="admin-button w-fit" disabled=\{!canAdd\}/)
  assert.doesNotMatch(source, /<form\b|type="submit"/)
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
  const route = readSource('../../api/src/routes/integrations/products.ts')
  const rows = readSource('../../api/src/services/integration-product-rows.ts')
  const schema = readSource('../../packages/schemas/src/integrations.ts')
  const service = readSource('../../api/src/services/integrations.ts')

  assert.doesNotMatch(route, /usageSummary/)
  assert.doesNotMatch(rows, /usageSummary|product_usage_/)
  assert.doesNotMatch(schema, /ProductUsageSummaryRecord|usageSummary/)
  assert.doesNotMatch(service, /connector_usage_events|product_usage/)
})
