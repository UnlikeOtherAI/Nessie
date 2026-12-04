import assert from 'node:assert/strict'
import test from 'node:test'
import { MailAutomationSettingsInputSchema, mailAutomationTeamSettings, resolveMailAutomationAction, resolveMailAutomationRecipients, clientsResponderOwnsMailArrival } from '../mail-automation-settings.js'
const team = 'd81f20db-90db-477b-96bb-f11d757d49cb'
const agent = 'ca961019-27ad-4ef3-9cb9-0b6838a8a881'
const other = 'cc83d707-1869-44b4-be87-2e0873278e61'
const settings = (folderActions: Record<string, string> = {}, defaultAction = 'inherit') =>
  ({ version: 1, teams: { [team]: { defaultAction, folderActions, routingTriggerIds: {} } } })
test('whole-mailbox defaults to no action and folder inheritance reads only its selected team', () => {
  assert.equal(resolveMailAutomationAction({}, team, ['INBOX']), 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: 'inherit' }, agent), team, ['INBOX']), agent)
  assert.equal(resolveMailAutomationAction(settings({}, agent), other, ['INBOX']), 'none')
})
test('excluded provider folders inherit only an explicitly named whole-mailbox default', () => {
  assert.equal(resolveMailAutomationAction(settings({}, agent), team, ['Junk'], { automationExcluded: true }), 'none')
  assert.equal(resolveMailAutomationAction(settings({ Junk: 'inherit' }, agent), team, ['Junk'], { automationExcluded: true }), agent)
  assert.equal(resolveMailAutomationAction(settings({ Junk: agent }), team, ['Junk'], { automationExcluded: true }), agent)
})
test('multi-label no-action wins and conflicting agents fail closed', () => {
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, SPAM: 'none' }), team, ['INBOX', 'SPAM']), 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, Work: other }), team, ['INBOX', 'Work']), 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: agent, Work: agent }), team, ['INBOX', 'Work']), agent)
})

test('only the actual excluded Gmail labels can admit their provider placement', () => {
  const placement = { automationExcluded: true, excludedFolderIds: ['SPAM'] }
  for (const inbox of [agent, 'inherit']) {
    assert.equal(resolveMailAutomationAction(settings({ INBOX: inbox }, agent), team, ['INBOX', 'SPAM'], placement), 'none')
  }
  assert.equal(resolveMailAutomationAction(settings({ SPAM: 'inherit' }, agent), team, ['INBOX', 'SPAM'], placement), agent)
  assert.equal(resolveMailAutomationAction(settings({ SPAM: 'inherit' }), team, ['INBOX', 'SPAM'], placement), 'none')
  assert.equal(resolveMailAutomationAction(settings({ SPAM: agent }), team, ['INBOX', 'SPAM'], placement), agent)
  assert.equal(resolveMailAutomationAction(settings({ SPAM: agent }), team, ['INBOX', 'SPAM'],
    { automationExcluded: true }), 'none', 'ambiguous excluded placement fails closed')
  assert.equal(resolveMailAutomationAction(settings({ SPAM: agent }), team, ['SPAM', 'TRASH'],
    { automationExcluded: true, excludedFolderIds: ['SPAM', 'TRASH'] }), 'none')
})


test('root inheritance is read as no action and is never accepted as a write', () => {
  assert.equal(mailAutomationTeamSettings(settings({}, 'inherit'), team)?.defaultAction, 'none')
  assert.equal(resolveMailAutomationAction(settings({ INBOX: 'inherit' }), team, ['INBOX']), 'none')
  assert.equal(MailAutomationSettingsInputSchema.safeParse({ defaultAction: 'inherit', folderActions: {} }).success, false)
  assert.equal(MailAutomationSettingsInputSchema.safeParse({ defaultAction: 'none', folderActions: { INBOX: 'inherit' } }).success, true)
})

test('Sent defaults to no action even with a whole-mailbox agent, and remains explicitly editable', () => {
  const placement = { automationExcluded: true }
  assert.equal(resolveMailAutomationAction(settings({}, agent), team, ['sent-provider-id'], placement), 'none')
  assert.equal(resolveMailAutomationAction(settings({ 'sent-provider-id': 'inherit' }, agent), team, ['sent-provider-id'], placement), agent)
  assert.equal(resolveMailAutomationAction(settings({ 'sent-provider-id': other }, agent), team, ['sent-provider-id'], placement), other)
})


test('Clients keeps its independently configured Inbox responder while a selected reader prevents duplicate wakes', () => {
  for (const stored of [{}, settings(), settings({}, 'none')]) {
    assert.equal(resolveMailAutomationAction(stored, team, ['INBOX']), 'none')
    assert.equal(clientsResponderOwnsMailArrival(stored, team, 'INBOX', agent), true)
    assert.equal(clientsResponderOwnsMailArrival(stored, team, 'Sent', agent, true), false)
    assert.equal(clientsResponderOwnsMailArrival(stored, team, 'Requests', agent), false)
  }
  assert.equal(clientsResponderOwnsMailArrival(settings({ INBOX: other }), team, 'INBOX', agent), false)
  assert.equal(clientsResponderOwnsMailArrival(settings({ INBOX: agent }), team, 'INBOX', agent), true)
  const dedicated = { version: 1, teams: { [team]: { defaultAction: 'none', folderActions: { INBOX: agent },
    routingTriggerIds: { [agent]: other } } } }
  assert.equal(clientsResponderOwnsMailArrival(dedicated, team, 'INBOX', agent), false)
})


test('standing inbox recipients dedupe and respect explicit folder choices', () => {
  const stored = { version: 1, teams: { [team]: {
    defaultAction: agent, inboxAgentIds: [agent, other, agent], folderActions: { Junk: 'none', Work: other },
    routingTriggerIds: { [agent]: agent, [other]: other },
  } } }
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, ['INBOX']), [agent, other])
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, ['INBOX', 'Work']), [other])
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, ['INBOX', 'Junk']), [])
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, ['INBOX'], { automationExcluded: true }), [])
  assert.equal(clientsResponderOwnsMailArrival(stored, team, 'INBOX', agent), false)
})


test('Graph standing inbox readers use exact provider folder IDs and dedupe within the selected team', () => {
  const inboxFolderId = 'AAMkInbox='
  const placement = { inboxFolderId }
  const teamSettings = { defaultAction: 'none', inboxAgentIds: [agent, other, agent], folderActions: {} }
  const stored = { version: 1, teams: { [team]: teamSettings } }
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, [inboxFolderId], placement), [agent, other])
  assert.deepEqual(resolveMailAutomationRecipients(stored, other, [inboxFolderId], placement), [])
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, ['inbox'], placement), [])
  assert.deepEqual(resolveMailAutomationRecipients(stored, team, [inboxFolderId.toLowerCase()], placement), [])
  assert.deepEqual(resolveMailAutomationRecipients({ ...stored, teams: { [team]: {
    ...teamSettings, folderActions: { [inboxFolderId]: 'none' },
  } } }, team, [inboxFolderId], placement), [])
})
