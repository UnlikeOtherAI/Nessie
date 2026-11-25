import assert from 'node:assert/strict'
import test from 'node:test'
import { chatText } from '../../modules/nessie-chat/android-ui/strings'

test('Android uses the selected locale and the Czech few form without Intl.PluralRules', () => {
  const expected = {
    'en-GB': ['1 reply', '2 replies', '5 replies'],
    'en-US': ['1 reply', '2 replies', '5 replies'],
    cs: ['1 odpověď', '2 odpovědi', '5 odpovědí'],
    de: ['1 Antwort', '2 Antworten', '5 Antworten'],
    es: ['1 respuesta', '2 respuestas', '5 respuestas'],
    fr: ['1 réponse', '2 réponses', '5 réponses'],
    it: ['1 risposta', '2 risposte', '5 risposte'],
  }
  for (const [language, forms] of Object.entries(expected)) {
    assert.deepEqual([1, 2, 5].map(count => chatText({ language }, '%lld replies', count)), forms)
  }
  assert.equal(chatText({ language: 'fr' }, '%lld replies', 0), '0 réponse')
  assert.equal(chatText({ language: 'unsupported' }, '%lld replies', 1), '1 reply')
})

test('Android fills iOS format arguments without interpreting substituted text as a format', () => {
  assert.equal(chatText({ language: 'cs' }, 'Also send to #%@', 'support %lld'), 'Odeslat také do #support %lld')
  assert.equal(chatText({}, '%2$@ • %1$lld%%', 21, 'Ready'), 'Ready • 21%')
  assert.equal(chatText({}, 'Uncatalogued string'), 'Uncatalogued string')
  assert.equal(chatText({ language: 'constructor' }, '__proto__'), '__proto__')
})
