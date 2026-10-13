import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveMailAutomationAction } from '../mail-automation-settings.js'
const team = 'd81f20db-90db-477b-96bb-f11d757d49cb'
const agent = 'ca961019-27ad-4ef3-9cb9-0b6838a8a881'
const other = 'cc83d707-1869-44b4-be87-2e0873278e61'
const settings = (folderActions: Record<string, string> = {}, defaultAction = 'inherit') =>
  ({ version: 1, teams: { [team]: { defaultAction, folderActions, routingTriggerIds: {} } } })
test('inherit uses selected-team whole-mailbox default and preserves legacy routing', () => {
  assert.equal(resolveMailAutomationAction({}, team, ['INBOX']), 'inherit')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: 'inherit' }, agent), team, ['INBOX']), agent)
  assert.equal(resolveMailAutomationAction(settings({}, agent), other, ['INBOX']), 'inherit')
})
test('excluded provider folders deny default and admit only explicit named overrides', () => {
  assert.equal(resolveMailAutomationAction(settings({}, agent), team, ['Junk'], { automationExcluded: true }), 'none')
  assert.equal(resolveMailAutomationAction(settings({ Junk: 'inherit' }, agent), team, ['Junk'], { automationExcluded: true }), 'none')
  assert.equal(resolveMailAutomationAction(settings({ Junk: agent }), team, ['Junk'], { automationExcluded: true }), agent)
})
test('multi-label no-action wins and conflicting agents fail closed', () => {
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, SPAM: 'none' }), team, ['INBOX', 'SPAM']), 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, Work: other }), team, ['INBOX', 'Work']), 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, Work: agent }), team, ['INBOX', 'Work']), agent)
})
