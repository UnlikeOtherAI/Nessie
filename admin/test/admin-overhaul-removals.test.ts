import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertTranslationCall } from './support/localization-assertions'

// The surfaces the admin overhaul's §9 removed or held back because nothing
// depends on them, and the doorways §6.1 added so Alerts is reachable on every
// shell. Pinned so none of them quietly returns.

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const readSource = (relative: string): string => readFileSync(path(relative), 'utf8')

test('Credits and billing has no seats row and no Compare plans', () => {
  // Nessie has no seat model: the row was a disabled preview labelled "Needs
  // backend", and Compare plans ran the same upgrade as the button beside it.
  assert.equal(existsSync(path('../src/components/features/billing/UoaBillingSeatsSection.tsx')), false)
  const billingDir = path('../src/components/features/billing')
  for (const file of readdirSync(billingDir)) {
    const source = readFileSync(`${billingDir}/${file}`, 'utf8')
    assert.doesNotMatch(source, /Compare plans|Manage seats|Needs backend|UoaBillingSeats/, file)
    assert.doesNotMatch(source, /UnlikeOtherAI billing|by SSO/, `${file} speaks to developers or names the provider`)
  }
})

test('an ordinary tool has no per-agent switch; explicit-grant tools keep theirs', () => {
  // `ToolGrant` rows are read only for explicit-grant connector tools with a
  // descriptor fingerprint (worker/src/run/mcp-tool-access.ts); the switch for
  // ordinary tools wrote rows nothing read.
  assert.equal(existsSync(path('../src/components/features/workflow-tools/ToolAgentAccessPanel.tsx')), false)
  const detail = readSource('../src/pages/ToolDetailPage.tsx')
  assert.match(detail, /tool\.requiresExplicitGrant \? \(/)
  assert.match(detail, /<ExplicitToolAgentAccessPanel/)
  assertTranslationCall(detail, 'workflowTools', 'detail.agentChoiceHint', /chosen on each agent’s own page/)
  const facade = readSource('../src/facades/tool-grants/hooks.ts')
  assert.doesNotMatch(facade, /useCreateToolGrant|useDeleteToolGrant/)
  // No protocol name in the registry's source strip.
  assert.doesNotMatch(readSource('../src/pages/ToolsPage.tsx'), /label: 'MCP'/)
})

test('Feedback wears no eyebrow for a group that does not exist', () => {
  assert.doesNotMatch(readSource('../src/pages/FeedbackPage.tsx'), /eyebrow=/)
})

test('Status hides the response agent and contact rules, and a save leaves them alone', () => {
  // Nothing routes an inbound message by them (plan §9, §12.7): hidden, not
  // deleted. Each write sends only the part that changed — the words, the
  // picture or the automatic end; the service keeps every field it is not sent
  // (api/src/services/user-statuses.ts).
  assert.equal(existsSync(path('../src/pages/settings/statuses/StatusRuleForm.tsx')), false)
  const detail = readSource('../src/pages/settings/StatusDetailPage.tsx')
  assert.doesNotMatch(detail, /agentEnabled|agentInstructions|Enable response agent|StatusRuleForm/)
  assert.match(detail,
    /type StatusPatch = \{ clearAfterMinutes\?: number \| null; emoji\?: string \| null; label\?: string \}/)
  assert.match(detail, /updateStatus\.mutateAsync\(\{ \.\.\.patch, statusId: statusId \?\? '' \}\)/)
  assert.doesNotMatch(detail, /statuses\.saveStatus/)
  const table = readSource('../src/pages/settings/statuses/StatusesTable.tsx')
  assert.doesNotMatch(table, />Contact rules<|Response agent answers/)
  assert.doesNotMatch(readSource('../src/facades/statuses/hooks.ts'), /useCreateStatusRule|useDeleteStatusRule/)
})

test('Access rules pick a role, and a default nothing restores offers no Delete', () => {
  const page = readSource('../src/pages/PolicyPage.tsx')
  assert.doesNotMatch(page, /Actor ID/)
  assertTranslationCall(page, 'operations', 'policy.roleLabel', /^Role$/)
  assert.match(page, /rule\.defaultRule === 'protected'\s*\? <span/)
  assertTranslationCall(page, 'operations', 'policy.cannotDelete', /Cannot be deleted/)
})

test('Alerts is reachable on every shell', () => {
  // The bell no longer disappears in focus mode; it is quieter there.
  const bell = readSource('../src/layouts/admin-shell/AlertsBell.tsx')
  assert.doesNotMatch(bell, /if \(focusModeEnabled\) \{\s*return null/)
  assert.match(bell, /muted=\{focusModeEnabled\}/)
  // A phone browser's home header carries it; the account menu every shell
  // opens has the row; the shared native shell row includes the same item.
  assert.match(readSource('../src/layouts/admin-shell/shell-items.ts'), /id: 'alerts'|base\('alerts'\)/)
  assert.match(readSource('../src/layouts/admin-shell/UserMenuPopover.tsx'), /to="\/alerts"/)
  const shellBar = readSource('../src/layouts/admin-shell/shell-bar.ts')
  assert.match(shellBar, /rootItems\(\['alerts', 'focus',/)
  assert.match(readSource('../src/layouts/admin-shell/shell-items.ts'), /onNavigate\('\/alerts'\)/)
})
