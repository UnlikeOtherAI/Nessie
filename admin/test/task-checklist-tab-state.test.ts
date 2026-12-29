import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
const readSource = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

test('a checklist keeps drafts only for what it creates and saves the rest as it changes', () => {
  const tab = readSource('../src/components/features/projects/kanban/TaskChecklistTab.tsx')
  const step = readSource('../src/components/features/projects/kanban/TaskChecklistStep.tsx')
  const writes = readSource('../src/components/features/projects/kanban/useTicketItemWrites.ts')
  assert.match(tab, /key=\{taskId\}/)
  assert.match(tab, /draftKey\('task-checklist', taskId\)/)
  assert.doesNotMatch(tab, /todo-templates|useAgents|agentId/)
  assert.match(tab, /create\.mutateAsync/)
  // One queue and one status line for the tab; no step keeps a Save of its own.
  assert.equal(tab.match(/useTicketItemWrites\(/g)?.length, 1)
  assert.doesNotMatch(step, /useTicketItemWrites\(/)
  assert.equal((tab + step + writes).match(/useAutosave</g)?.length, 1)
  assert.equal((tab + step).match(/<SaveStatus /g)?.length, 1)
  assert.doesNotMatch(tab + step, /saveTitle|saveStep|saveResult/)
  assert.doesNotMatch(step, /draftKey\('task-checklist-step'/)
  assert.match(step, /onBlur=\{onCommit\}/)
})
test('task updates refresh an open checklist through the existing activity socket', () => {
  const realtime = readSource('../src/facades/agents/realtime.ts')
  assert.match(realtime, /taskKeys\.checklist\(message\.data\.taskId\)/)
})
