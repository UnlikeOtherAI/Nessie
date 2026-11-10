import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

/**
 * Deleting an agent from its own page (Advanced › Delete agent) removed the
 * agent and left the person on "This agent could not be found". The delete's
 * success hook re-reads every agent query and waits for it; the deleted
 * agent's own read answers 404, which replaces the page, and a callback handed
 * to `mutate()` is not called once the component that made the call is gone.
 * Leaving is therefore asked for by the hook itself, before that re-read.
 */
test('deleting an agent from its own page leaves the page as the request succeeds', () => {
  const mutations = readSource('../src/facades/agents/mutations.ts')
  const hook = mutations.slice(mutations.indexOf('export const useDeleteAgent'))
  const told = hook.indexOf('onDeleted?.()')
  const reread = hook.indexOf('invalidateQueries')
  assert.ok(told > 0 && told < reread, 'the caller hears of the delete before the agent queries are read again')

  const dialog = readSource('../src/components/features/agents/AgentDeleteDialog.tsx')
  assert.match(dialog, /useDeleteAgent\(onDeleted \? \(\) => \{ onClose\(\); onDeleted\(\) \} : undefined\)/)
  // The list, which stays where it is, still closes its dialog once its rows are read again.
  assert.match(dialog, /remove\.mutate\(agent\.id, onDeleted \? undefined : \{ onSuccess: onClose \}\)/)

  const advanced = readSource('../src/components/features/agents/page/AgentAdvancedTab.tsx')
  assert.match(advanced, /onDeleted=\{\(\) => void navigate\('\/admin\/agents', \{ replace: true \}\)\}/)
})
