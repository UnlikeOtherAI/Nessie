import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const source = readFileSync(
  join(process.cwd(), 'src', 'pages', 'settings', 'OrganizationModelsPage.tsx'),
  'utf8',
)
const copy = JSON.parse(readFileSync(
  join(process.cwd(), 'src', 'i18n', 'locales', 'en-GB', 'settingsConnections.json'),
  'utf8',
)) as { models: { bulkDialogBody: string } }

test('deployment model filters are server-side URL state', () => {
  assert.match(source, /searchParams\.get\('model'\)/)
  assert.match(source, /searchParams\.get\('provider'\)/)
  assert.match(source, /useDeploymentModelCatalog\(true, filters, teamId\)/)
  assert.match(source, /next\.delete\('cursor'\)/)
  assert.doesNotMatch(source, /catalog\.items\.filter/)
})

test('the shared surface uses team-scoped catalogue controls when given a team', () => {
  assert.match(source, /useSetDeploymentModelsEnabled\(teamId\)/)
  assert.match(source, /useSetDeploymentModelEnabled\(teamId\)/)
  assert.match(source, /eyebrow=\{teamId \? t\('models\.team'\) : t\('models\.organisation'\)\}/)
  assert.doesNotMatch(source, /Every model this deployment can run, as the model service/)
})

test('bulk availability acts on the filtered catalogue rather than shown rows', () => {
  assert.match(source, /useSetDeploymentModelsEnabled\(teamId\)/)
  assert.match(source, /setBulkEnabled\.mutate\(\s*\{ \.\.\.filters, enabled \}/)
  assert.match(source, /t\('models\.bulkDialogBody'/)
  assert.match(copy.models.bulkDialogBody, /across the full catalogue/)
  assert.match(copy.models.bulkDialogBody, /not only the rows on this page/)
  assert.doesNotMatch(source, /catalog\.items\.map\([^)]*setEnabled/)
})

test('bulk controls wait for the visible filter to be the applied filter', () => {
  assert.match(source, /const filtersSettled = modelFilter === debouncedModelFilter/)
  assert.match(source, /disabled=\{!filtersSettled \|\| !matchingCount/)
})
