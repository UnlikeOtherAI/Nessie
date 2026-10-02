import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
const readSource = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

test('checklist editors own task-scoped drafts and expose direct creation without agent stores', () => {
  const tab = readSource('../src/components/features/projects/kanban/TaskChecklistTab.tsx')
  const step = readSource('../src/components/features/projects/kanban/TaskChecklistStep.tsx')
  assert.match(tab, /key=\{taskId\}/)
  assert.match(tab, /draftKey\('task-checklist', taskId\)/)
  assert.match(step, /draftKey\('task-checklist-step', `\$\{taskId\}:\$\{step.key\}`\)/)
  assert.doesNotMatch(tab, /todo-templates|useAgents|agentId/)
  assert.match(tab, /create\.mutateAsync/)
  assert.match(step, /draftRef.current\[name\] === sent/)
})
test('task updates refresh an open checklist through the existing activity socket', () => {
  const realtime = readSource('../src/facades/agents/realtime.ts')
  assert.match(realtime, /taskKeys\.checklist\(message\.data\.taskId\)/)
})
