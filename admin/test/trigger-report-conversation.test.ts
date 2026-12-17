import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  triggerConversationChoice, triggerReportPlacement,
} from '../src/components/features/triggers/trigger-report-conversation'
import { getDefaultWebhookState } from '../src/components/features/triggers/webhook-trigger-form'

/** Where a new trigger reports in an agent's DM with one person, as the editor says and sends it. */

const dm = { defaultThreadId: 'general', id: 'dm', isGroupDm: false, type: 'dm' }
const repeating = { scheduleMode: 'cron' as const, targetKind: 'agent' as const, triggerType: 'scheduled' as const }
const base = {
  catalogueThreads: null, form: repeating, isEmail: false, mode: 'create' as const,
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

  it('says nothing for what reports where it always has', () => {
    const cases = [
      { ...base, form: { ...repeating, scheduleMode: 'once' as const } },
      { ...base, form: { ...repeating, triggerType: 'manual' as const } },
      { ...base, form: { ...repeating, triggerType: 'ticket_changed' as const } },
      { ...base, form: { ...repeating, triggerType: 'event' as const }, isEmail: true },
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
