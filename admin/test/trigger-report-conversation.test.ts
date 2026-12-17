import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  editorReportPlacement, triggerConversationChoice, triggerReportPlacement,
} from '../src/components/features/triggers/trigger-report-conversation'
import { emailTriggerDestination, isClientsEmailRole } from '../src/components/features/triggers/email-trigger-form'
import { getDefaultWebhookState } from '../src/components/features/triggers/webhook-trigger-form'

/** Where a new trigger reports in an agent's DM with one person, as the editor says and sends it. */

const dm = { defaultThreadId: 'general', id: 'dm', isGroupDm: false, type: 'dm' }
const repeating = { scheduleMode: 'cron' as const, targetKind: 'agent' as const, triggerType: 'scheduled' as const }
const base = {
  catalogueThreads: null, email: 'none' as const, form: repeating, mode: 'create' as const,
  openedInChannelId: undefined, openedInThreadId: undefined, targetChannel: dm,
}

describe('the editor sentence', () => {
  it('says a standing trigger in an agent DM gets a conversation of its own', () => {
    assert.deepEqual(triggerReportPlacement(base), { hereOffered: false, ownConversation: true })
    for (const form of [
      { ...repeating, triggerType: 'interval' as const },
      { ...repeating, triggerType: 'event' as const },
      { ...repeating, triggerType: 'webhook' as const, webhook: getDefaultWebhookState() },
    ]) assert.equal(triggerReportPlacement({ ...base, form }).ownConversation, true, form.triggerType)
  })

  it('counts an email watch that posts into the DM as standing, whatever the catalogue says', () => {
    const watch = { ...base, email: 'posts' as const, form: { ...repeating, triggerType: 'event' as const } }
    assert.equal(triggerReportPlacement(watch).ownConversation, true)
    assert.equal(triggerReportPlacement({ ...watch, catalogueThreads: 'per_subject' }).ownConversation, true)
  })

  it('says nothing for what reports where it always has', () => {
    const cases = [
      { ...base, form: { ...repeating, scheduleMode: 'once' as const } },
      { ...base, form: { ...repeating, triggerType: 'manual' as const } },
      { ...base, form: { ...repeating, triggerType: 'ticket_changed' as const } },
      { ...base, form: { ...repeating, triggerType: 'event' as const }, email: 'clients' as const },
      { ...base, form: { ...repeating, triggerType: 'event' as const }, catalogueThreads: 'per_subject' },
      { ...base, form: { ...repeating, triggerType: 'webhook' as const,
        webhook: { ...getDefaultWebhookState(), source: 'untrusted' as const } } },
      { ...base, mode: 'edit' as const },
      { ...base, targetChannel: { ...dm, isGroupDm: true } },
      { ...base, targetChannel: { ...dm, type: 'standard' } },
      { ...base, targetChannel: undefined },
    ]
    for (const input of cases) assert.equal(triggerReportPlacement(input).ownConversation, false, JSON.stringify(input))
  })
})

describe('"Post in this conversation instead"', () => {
  it('is offered when opened from one of the DM\'s conversations, not from its General thread', () => {
    assert.equal(triggerReportPlacement({ ...base, openedInChannelId: 'dm', openedInThreadId: 'chat' }).hereOffered,
      true)
    assert.equal(triggerReportPlacement({ ...base, openedInChannelId: 'dm', openedInThreadId: 'general' }).hereOffered,
      false)
    assert.equal(triggerReportPlacement({ ...base, openedInChannelId: 'other', openedInThreadId: 'chat' }).hereOffered,
      false)
  })

  it('sends here only when offered and ticked, own otherwise, and nothing where it does not apply', () => {
    const offered = { hereOffered: true, ownConversation: true }
    assert.equal(triggerConversationChoice(offered, true), 'here')
    assert.equal(triggerConversationChoice(offered, false), 'own')
    assert.equal(triggerConversationChoice({ hereOffered: false, ownConversation: true }, true), 'own')
    assert.equal(triggerConversationChoice({ hereOffered: false, ownConversation: false }, true), undefined)
  })
})

describe('an email watch in the editor', () => {
  const agentDm = { defaultThreadId: 'general', id: 'dm', isGroupDm: false, type: 'dm' }
  const room = { defaultThreadId: 'room-general', id: 'room', isGroupDm: false, type: 'standard' }
  const watch = (replyBehavior: 'review' | 'automatic', targetChannelId: string | undefined) => ({
    catalogueThreads: null, channels: [agentDm, room],
    form: { email: { replyBehavior } as never, scheduleMode: 'cron' as const, targetChannelId,
      targetKind: 'agent' as const, triggerType: 'event' as const },
    isEmail: true, mode: 'create' as const, opened: { targetChannelId: 'dm', targetThreadId: 'chat' },
  })

  it('tells a Clients-managed reply from a watch that posts', () => {
    assert.equal(isClientsEmailRole(true, 'automatic'), false)
    assert.equal(isClientsEmailRole(false, 'review'), false)
    assert.equal(isClientsEmailRole(false, 'automatic'), true)
  })

  it('offers the choice to the Personal Assistant and to an agent in review mode, in the DM it posts to', () => {
    assert.deepEqual(editorReportPlacement({ ...watch('automatic', undefined), personalAssistant: true }),
      { hereOffered: true, ownConversation: true })
    assert.deepEqual(editorReportPlacement({ ...watch('review', undefined), personalAssistant: false }),
      { hereOffered: true, ownConversation: true })
  })

  it('offers nothing for a Clients-managed reply or a watch that posts into a room', () => {
    assert.equal(editorReportPlacement({ ...watch('automatic', undefined), personalAssistant: false })
      .ownConversation, false)
    assert.equal(editorReportPlacement({ ...watch('review', 'room'), personalAssistant: false }).ownConversation,
      false)
  })

  it('names the room the save will name, with the conversation it was set up from when that is the room\'s', () => {
    // The Personal Assistant's watch posts in the conversation it was set up from, whatever the form's room says:
    // "Post in this conversation instead" is offered there, so the save names that conversation.
    assert.deepEqual(emailTriggerDestination({ formChannelId: 'room', personalAssistant: true,
      pinnedChannelId: 'dm', pinnedThreadId: 'chat' }), { targetChannelId: 'dm', targetThreadId: 'chat' })
    assert.deepEqual(emailTriggerDestination({ formChannelId: undefined, personalAssistant: false,
      pinnedChannelId: 'dm', pinnedThreadId: 'chat' }), { targetChannelId: 'dm', targetThreadId: 'chat' })
    // An agent's watch the form points at another room takes no thread of the room it was set up from.
    assert.deepEqual(emailTriggerDestination({ formChannelId: 'room', personalAssistant: false,
      pinnedChannelId: 'dm', pinnedThreadId: 'chat' }), { targetChannelId: 'room', targetThreadId: undefined })
    assert.deepEqual(emailTriggerDestination({ formChannelId: 'dm', personalAssistant: false,
      pinnedChannelId: 'dm', pinnedThreadId: 'chat' }), { targetChannelId: 'dm', targetThreadId: 'chat' })
    assert.deepEqual(emailTriggerDestination({ formChannelId: 'room', personalAssistant: true,
      pinnedChannelId: undefined, pinnedThreadId: undefined }), { targetChannelId: 'room', targetThreadId: undefined })
  })
})
