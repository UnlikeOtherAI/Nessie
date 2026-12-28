import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL } from 'node:url'

const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as T
const catalogue = read<{
  strings: Record<string, { localizations: Record<string, { stringUnit?: { value: string; state: string } }> }>
}>('../../modules/nessie-chat/ios/NativeChat.xcstrings')
const languages = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']

test('each channel announcement conflict has the same recovery advice on the web and both phones', () => {
  const messages = (language: string) => read<{ overhaul: Record<string, string> }>(
    '../../../admin/src/i18n/locales/' + language + '/channels.json',
  ).overhaul
  const english = messages('en-GB')
  for (const language of languages) {
    const copy = messages(language === 'en' ? 'en-GB' : language)
    for (const reason of ['announcementsNeedPublic', 'turnOffMandatory', 'confirmationsNeedPublic', 'removeAutomations']) {
      const unit = catalogue.strings[english[reason]!]?.localizations[language]?.stringUnit
      assert.equal(unit?.state, 'translated')
      assert.equal(unit?.value, copy[reason])
    }
  }
})

function conversationCopy(language: string): Record<string, string> {
  const base = '../../../admin/src/i18n/locales/' + (language === 'en' ? 'en-GB' : language) + '/'
  const conversations = read<{
    source: Record<string, string>; body: Record<string, string>; list: Record<string, string>; newConversation: string
  }>(base + 'agentConversations.json')
  const channels = read<{
    child: { move: Record<string, string> }; tabs: { triggers: string; tickets: string }
    overhaul: { deleteTicketCardConsequences: string }
  }>(base + 'channels.json')
  const { triggers } = read<{ triggers: { addOfType: string; alsoHere: { title: string } } }>(base + 'agents.json')
  const { emailReceived } = read<{ emailReceived: { label: string } }>(base + 'triggers.json')
  return {
    ...conversations.source, ...conversations.body, ...conversations.list, ...channels.child.move,
    newConversation: conversations.newConversation,
    // The tab, not the retired ticket fold, supplies this shared catalogue label.
    tickets: channels.tabs.tickets, triggers: channels.tabs.triggers,
    deleteTicketCardConsequences: channels.overhaul.deleteTicketCardConsequences,
    alsoHere: triggers.alsoHere.title, addEmail: triggers.addOfType.replace('{{type}}', emailReceived.label),
  }
}

test('the catalogue of both phones uses the Admin conversation, ticket, move and trigger copy', () => {
  const source = conversationCopy('en-GB')
  for (const language of languages) {
    const translated = conversationCopy(language)
    for (const [name, english] of Object.entries(source)) {
      const key = english.replace('{{value}}', '%lld')
      const unit = catalogue.strings[key]?.localizations[language]?.stringUnit
      assert.equal(unit?.state, 'translated', language + ' ' + key)
      const expected = translated[name]!
      assert.equal(unit?.value, expected.replace('{{value}}', '%lld'), language + ' ' + key)
    }
    for (const key of ['Running', 'Failed', '%lld unread', 'Set up email triggers', 'Use 80 characters or fewer.',
      'We couldn’t confirm whether the updates moved.', 'The updates were not moved.']) {
      const unit = catalogue.strings[key]?.localizations[language]?.stringUnit
      assert.equal(unit?.state, 'translated', language + ' ' + key)
    }
  }
})
