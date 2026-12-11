import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { weeklyRecipientStage, weeklyReuseKeys } from '../../api/test/fixtures/weekly-recipient-operations.mjs'
import { caseKey } from './score.mjs'
import { configuredSource, conversationPages, goalSource, memberPage, weeklyRecipients } from './suite-comparisons.mjs'
import { explicitLaunches } from './suite-explicit.mjs'
import { assignedItem } from './suite-assigned-item.mjs'

const weekly = JSON.parse(readFileSync(new URL('../../api/test/fixtures/weekly-publication-recipient-keys.json', import.meta.url)))
const conversationKeys = JSON.parse(readFileSync(new URL('./conversation-page-keys.json', import.meta.url)))
const launch = (entry, operation, audience) => [entry, 'http', 'human-invoker', operation, 'read', audience]
export const comparisons = [
  { name: 'conversation-pages', run: conversationPages, keys: conversationKeys },
  { name: 'configured-source', run: configuredSource, keys: [
    ['02.02', 'worker-run', 'saved-policy-authorizer', 'read-configured-source-as-live-authorizer', 'read', 'configured-destination'],
  ] },
  { name: 'goal-source', run: goalSource, keys: [
    ['17.01', 'worker', 'inherited-run', 'read-source-page', 'read', 'origin-conversation'],
  ] },
  { name: 'assigned-item', run: assignedItem, keys: [
    ['15.01', 'worker', 'task-set-owner', 'read-assigned-item', 'read', 'task-set-destination'],
  ] },
  { name: 'weekly-recipients', run: weeklyRecipients,
    keys: [...weekly.cases.map(row => row.key).filter(key => Object.hasOwn(weeklyRecipientStage, key[3])), ...weeklyReuseKeys] },
  { name: 'member-page', run: memberPage, keys: [
    ['09.05', 'agent-tool', 'exact-space-authorized-member', 'retain-page-version-and-placement', 'read', 'exact-space-scoped-context'],
  ] },
  { name: 'explicit-pages', run: context => explicitLaunches(context, true), keys: [
    launch('04.01', 'read-source-page', 'configured-destination'),
    launch('04.05', 'read-source-page', 'personal-assistant-conversation'),
    launch('04.07', 'read-source-page', 'project-manager-conversation'),
  ] },
  { name: 'explicit-handoffs', run: context => explicitLaunches(context, false), keys: [
    launch('04.08', 'read-authorized-handoff-input', 'design-conversation'),
    launch('04.09', 'read-authorized-handoff-input', 'agent-mailbox'),
  ] },
]

export function planCoverage(inventory) {
  const inventoryKeys = inventory.cases.map(caseKey)
  const selected = new Set(comparisons.flatMap(group => group.keys.map(key => JSON.stringify(key))))
  const registered = new Set(inventoryKeys)
  assert.equal(registered.size, inventoryKeys.length, 'Duplicate inventory key')
  for (const key of selected) assert.ok(registered.has(key), 'Suite comparison outside the inventory: ' + key)
  return { revision: inventory.sourceRevision, inventoryKeys: registered.size, plannedKeys: selected.size,
    groups: comparisons.map(({ name, keys }) => ({ name, keys })),
    withoutAdapter: inventoryKeys.filter(key => !selected.has(key)).map(key => JSON.parse(key)) }
}
