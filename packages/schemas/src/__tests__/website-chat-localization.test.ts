import assert from 'node:assert/strict'
import { it } from 'node:test'
import { WebsiteChatAppearanceSchema, WebsiteChatLocalizationSchema } from '../website-chat.js'

it('accepts existing widgets and canonical regional language tags', () => {
  assert.equal(WebsiteChatAppearanceSchema.parse({}).localization, undefined)
  const settings = WebsiteChatLocalizationSchema.parse({ translations: { 'pt-br': { name: 'Nome' } } })
  assert.equal(settings.translations['pt-BR']?.name, 'Nome')
})

it('bounds text, locale inventories and keys, and does not expose AI disclosure as an editable slot', () => {
  for (const input of [
    { translations: { 'not_a_language': { name: 'Name' } } },
    { translations: { cs: { title: 'x'.repeat(61) } } },
    { translations: { cs: { name: ' ' } } },
    { translations: { cs: { aiDisclosure: 'Hidden' } } },
    { keys: { name: 'x'.repeat(201) } },
    { keys: { __unknown: 'foo' } },
  ]) assert.equal(WebsiteChatLocalizationSchema.safeParse(input).success, false)
  assert.equal(WebsiteChatLocalizationSchema.safeParse({ translations:
    Object.fromEntries(Array.from({ length: 31 }, (_, index) => [`en-x-${index}`, {}])),
  }).success, false)
})
