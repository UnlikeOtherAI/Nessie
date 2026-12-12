import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const read = (...path: string[]) => readFileSync(join(process.cwd(), 'src', ...path), 'utf8')

const navSource = read('layouts', 'admin-shell', 'admin-nav-items.tsx')
const teamPageSource = read('pages', 'admin', 'TeamPage.tsx')
const overridesSource = read('pages', 'settings', 'team', 'TeamOverridesPage.tsx')
const entitlementsSource = read('pages', 'admin', 'scope-entitlements.ts')
const modelsPageSource = read('pages', 'admin', 'ModelsPage.tsx')
const hooksSource = read('facades', 'inference-models', 'hooks.ts')
const agentQueriesSource = read('facades', 'agents', 'queries.ts')
const agentFormSource = read('components', 'features', 'agents', 'page', 'useAgentConfigForm.ts')

test('AI models is one Admin page, and a team narrows it at its own scope there', () => {
  assert.match(navSource, /path: '\/admin\/models', label: 'AI models'[\s\S]*?leading: \{ icon: 'aiModels' \}/)
  // The one catalogue surface, at the scope the address names.
  assert.match(modelsPageSource, /useAdminScope\(/)
  assert.match(modelsPageSource, /<ModelAvailabilitySettings/)
  assert.match(modelsPageSource, /teamId: scope\.teamId/)
  // The team's page hosts no copy of it: its Overrides rows open this page
  // with the team chosen, the way they open Company connections and Keys.
  assert.doesNotMatch(teamPageSource, /ModelAvailabilitySettings|SecretsPanel/)
  assert.match(overridesSource, /teamDoorway\(modelScopeOptions\(viewer, \[team\]\), '\/admin\/models', team\.id\)/)
  assert.match(entitlementsSource, /teamScopedPath\(path, teamId\)/)
})

test('team availability calls team-scoped catalogue endpoints', () => {
  assert.match(hooksSource, /\/api\/v1\/inference\/teams\/\$\{encodeURIComponent\(teamId\)\}\/model-catalog/)
  assert.match(hooksSource, /inferenceModelKeys\.teamCatalog\(teamId\)/)
  // The page's own `?scope=` names the team; a pagination scope written into
  // the same unprefixed param would overwrite it on the first Next.
  assert.doesNotMatch(hooksSource, /scope: teamId/)
})

test('editing an agent asks for that agent team model policy explicitly', () => {
  assert.match(agentQueriesSource, /\/api\/v1\/agents\/models\?agentId=/)
  assert.match(agentFormSource, /useAgentModelOptions\(agent\?\.id\)/)
})
